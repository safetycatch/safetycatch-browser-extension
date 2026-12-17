// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// OPTIONAL real-browser smoke test (not part of `npm run check`):
//   npm run build && npm run smoke            functional checks
//   npm run smoke -- --perf                   also measures the added page-load cost
//   npm run smoke -- --load-only              only the page-load cost, twice (quick, for comparing two builds)
//   npm run smoke -- --only=lure              only the groups of checks whose name contains the text
//
// It loads the built extension (dist/chrome) into headless Chrome or Edge with
// a throw-away profile and drives the harmless pages in test/pages/ with real,
// trusted input events over the Chrome DevTools Protocol. No dependencies: the
// protocol is spoken over the browser's debugging pipe.
//
// Recent Chrome ignores --load-extension, so the extension is installed with
// the protocol command Extensions.loadUnpacked (needs --remote-debugging-pipe
// and --enable-unsafe-extension-debugging). Set BROWSER=edge, BROWSER=chrome or BROWSER=/path/to/browser to
// choose a browser. Every host name except localhost is made unresolvable, so
// the test cannot reach the internet.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { type BrowserRun, newBrowserRun, removeLeftovers } from './browser.ts';
import { startPages } from './serve-pages.ts';
import { MODULE_IDS } from '../src/shared/modules.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const extensionDir = join(root, 'dist', 'chrome');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const PERF = process.argv.includes('--perf');
const LOAD_ONLY = process.argv.includes('--load-only');
/** `--busy-only`: only the busy-page CPU cost, with the extension functions that used the most time. */
const BUSY_ONLY = process.argv.includes('--busy-only');
/**
 * `--policy` (Windows, administrator terminal): set family-safety settings through the browser's
 * policy registry (HKEY_LOCAL_MACHINE, as docs/MANAGED.md describes) for this test build's extension
 * id only, check that the extension reads and locks them, then delete the key again. Without
 * administrator rights Windows refuses the write and the group is skipped.
 */
const POLICY = process.argv.includes('--policy') && process.platform === 'win32';
const VERBOSE = process.argv.includes('--verbose');
/** `--only=<text>`: run only the groups whose name contains the text (while working on one protection). */
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? '';
/** `--shots=<folder>`: save a screenshot of each main warning there (for design review and store images). */
const SHOTS = process.argv.find((a) => a.startsWith('--shots='))?.slice('--shots='.length) ?? '';
/** Upper limit for the functional checks. */
const LIMIT_MS = 240_000;

/** Host names that stand in for real sign-in and platform sites; all are mapped to the local test server. */
const DEVICE_HOSTS = ['aka.ms', 'microsoft.com'];
/** A stand-in website that is not localhost, for the "ConsentFix" paste guard (which stays quiet on localhost). */
const PASTE_HOST = 'free-tools.example';
/** Port of the local test-page server, once it runs: the ConsentFix page is treated as a secure site, so it has the clipboard API. */
let pagesPort = 0;
const PLATFORM_HOSTS = ['safetycatch-test.weebly.com', 'safetycatch-test.wixsite.com', 'safetycatch-test.blogspot.com'];

/** `BROWSER=edge` / `BROWSER=chrome` pick a browser by name instead of by path. */
function browserByName(value: string): RegExp | null {
  const v = value.trim().toLowerCase();
  if (v === 'edge' || v === 'msedge') return /msedge|microsoft[- ]edge/i;
  if (v === 'chrome' || v === 'google-chrome') return /chrome(\.exe)?$|google-chrome$|Google Chrome$/i;
  return null;
}

function browsers(): string[] {
  const candidates = [
    process.env['BROWSER'] ?? '',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  const chosen = process.env['BROWSER'] ?? '';
  const installed = candidates.filter((c, i) => c !== '' && candidates.indexOf(c) === i && existsSync(c));
  const named = browserByName(chosen);
  if (named !== null) return installed.filter((c) => named.test(c)); // BROWSER=edge or BROWSER=chrome: that browser's usual install places
  if (chosen !== '') return existsSync(chosen) ? [chosen] : []; // an explicit path is used alone, without falling back
  return installed;
}

interface Message {
  id?: number;
  method?: string;
  params?: Json;
  result?: Json;
  error?: { message: string };
  sessionId?: string;
}

/** Chrome DevTools Protocol over the debugging pipe: JSON messages separated by a zero byte. */
class Cdp {
  private nextId = 0;
  private readonly pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  readonly problems: string[] = [];
  readonly notes: string[] = [];
  /** How many times an extension service worker started (the browser may stop and restart it). */
  workerStarts = 0;
  extensionId = '';
  private readonly write: (text: string) => void;

  constructor(write: (text: string) => void) {
    this.write = write;
  }

  /** The debugging pipe: JSON messages separated by a zero byte. Needed for Extensions.loadUnpacked. */
  static overPipe(out: Writable, input: Readable): Cdp {
    const zero = String.fromCharCode(0);
    const cdp = new Cdp((text) => out.write(text + zero));
    let buffer: Buffer = Buffer.alloc(0);
    input.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (let end = buffer.indexOf(0); end >= 0; end = buffer.indexOf(0)) {
        const text = buffer.subarray(0, end).toString('utf8');
        buffer = buffer.subarray(end + 1);
        cdp.receive(JSON.parse(text) as Message);
      }
    });
    return cdp;
  }

  /** A WebSocket to the browser's debugging port (fallback for browsers that do not answer on the pipe). */
  static async overSocket(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('could not connect to the debugging port')), { once: true });
    });
    const cdp = new Cdp((text) => ws.send(text));
    ws.addEventListener('message', (m) => cdp.receive(JSON.parse(String(m.data)) as Message));
    return cdp;
  }

  private receive(m: Message): void {
    if (m.id !== undefined) {
      const waiting = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) waiting?.reject(new Error(m.error.message));
      else waiting?.resolve(m.result ?? {});
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled' && (m.params?.type === 'error' || m.params?.type === 'warning')) {
      const where = String(m.params?.stackTrace?.callFrames?.[0]?.url ?? '');
      if (where.startsWith('chrome-extension://')) this.notes.push(`console.${m.params.type}: ${JSON.stringify((m.params.args ?? []).map((a: Json) => a.value ?? a.description)).slice(0, 300)}`);
    }
    if (m.method === 'Target.targetCreated' && m.params?.targetInfo?.type === 'service_worker' && this.extensionId !== '' && String(m.params.targetInfo.url).startsWith(`chrome-extension://${this.extensionId}/`)) this.workerStarts++;
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params?.exceptionDetails;
      const where = String(d?.url ?? d?.stackTrace?.callFrames?.[0]?.url ?? '');
      // Only problems in the extension's own code count.
      if (where.startsWith('chrome-extension://')) this.problems.push(`${d?.exception?.description ?? d?.text} (${where}:${d?.lineNumber})`.slice(0, 400));
    }
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<Json> {
    const id = ++this.nextId;
    this.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

interface UiButton {
  nodeId: number;
  text: string;
  hidden: boolean;
  where: 'banner' | 'modal';
}

interface UiView {
  /** All text inside the warning UI. */
  text: string;
  modalText: string;
  bannerText: string;
  buttons: UiButton[];
  inputs: number[];
}

class Tab {
  readonly cdp: Cdp;
  readonly sessionId: string;
  readonly targetId: string;

  constructor(cdp: Cdp, sessionId: string, targetId: string) {
    this.cdp = cdp;
    this.sessionId = sessionId;
    this.targetId = targetId;
  }

  static async open(cdp: Cdp, url = 'about:blank'): Promise<Tab> {
    const { targetId } = await cdp.send('Target.createTarget', { url });
    return Tab.attach(cdp, targetId);
  }

  static async attach(cdp: Cdp, targetId: string): Promise<Tab> {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const tab = new Tab(cdp, sessionId, targetId);
    for (const method of ['Page.enable', 'Runtime.enable', 'DOM.enable']) await tab.send(method);
    await tab.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    return tab;
  }

  /** With `--shots`, save what the tab shows now as <name>.png. */
  async shot(name: string): Promise<void> {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    // Store size (1280 x 800) in the light theme; both are put back after the capture.
    await this.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(400);
    // A page that keeps the renderer busy can stall a capture: give up after 15 seconds, the checks matter more.
    const got = (await Promise.race([this.send('Page.captureScreenshot', { format: 'png' }), sleep(15000).then(() => null)])) as { data: string } | null;
    await this.send('Emulation.clearDeviceMetricsOverride');
    await this.send('Emulation.setEmulatedMedia', { features: [] });
    if (got) writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(got.data, 'base64'));
    else console.log(`screenshot ${name}: the capture did not finish in 15 seconds`);
  }

  send(method: string, params: Json = {}): Promise<Json> {
    return this.cdp.send(method, params, this.sessionId);
  }

  async ev<T>(expression: string): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value as T;
  }

  /**
   * Run a script in a separate world of the same page, as if from a click. Browser functions there are untouched,
   * so a clipboard write made this way is one the extension's page hooks never see.
   */
  async evBehindHooks<T>(expression: string): Promise<T> {
    const tree = await this.send('Page.getFrameTree');
    const world = await this.send('Page.createIsolatedWorld', { frameId: tree.frameTree.frame.id, worldName: 'smoke-behind-hooks' });
    const r = await this.send('Runtime.evaluate', { expression, contextId: world.executionContextId, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value as T;
  }

  /** Navigate and wait until the page has loaded. Returns false when the browser could not load it. */
  async goto(url: string, timeoutMs = 15_000): Promise<boolean> {
    const r = await this.send('Page.navigate', { url, transitionType: 'typed' });
    if (r.errorText) return false;
    const want = url.split('#')[0] as string;
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const state = await this.ev<string>('document.readyState + "|" + location.href').catch(() => '');
      if (state.startsWith('complete|') && state.slice(9).split('#')[0] === want) return true;
      await sleep(80);
    }
    return false;
  }

  async mouse(x: number, y: number, holdMs = 0): Promise<void> {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    if (holdMs > 0) await sleep(holdMs);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  /** A real (trusted) click on a page element. */
  async click(selector: string): Promise<void> {
    const box = await this.ev<{ x: number; y: number } | null>(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
    );
    if (!box) throw new Error(`no element ${selector}`);
    await this.mouse(box.x, box.y);
  }

  /** A real click (or press-and-hold) on a node inside the warning UI's closed shadow root. */
  async clickNode(nodeId: number, holdMs = 0): Promise<void> {
    await this.send('DOM.scrollIntoViewIfNeeded', { nodeId }).catch(() => undefined);
    const { model } = await this.send('DOM.getBoxModel', { nodeId });
    const q = model.content as number[];
    await this.mouse(((q[0] as number) + (q[4] as number)) / 2, ((q[1] as number) + (q[5] as number)) / 2, holdMs);
  }

  async key(key: string, code: string, vk: number, extra: Json = {}): Promise<void> {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, ...extra });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers: extra.modifiers ?? 0 });
  }

  /** Type one printable character with real key events. */
  type(char: string): Promise<void> {
    return this.key(char, `Key${char.toUpperCase()}`, char.toUpperCase().charCodeAt(0), { text: char });
  }

  /** A real copy (Ctrl+C) of the current selection. */
  copy(): Promise<void> {
    return this.key('c', 'KeyC', 67, { modifiers: 2, commands: ['copy'] });
  }

  /** A real paste (Ctrl+V) from the browser clipboard. */
  paste(): Promise<void> {
    return this.key('v', 'KeyV', 86, { modifiers: 2, commands: ['paste'] });
  }

  /** Read the warning UI. It lives in a closed shadow root that page scripts cannot see; the protocol can. */
  async ui(): Promise<UiView> {
    const { root: documentNode } = await this.send('DOM.getDocument', { depth: -1, pierce: true });
    const view: UiView = { text: '', modalText: '', bannerText: '', buttons: [], inputs: [] };
    const attr = (n: Json, name: string): string | undefined => {
      const list = (n.attributes ?? []) as string[];
      const i = list.findIndex((v, index) => index % 2 === 0 && v === name);
      return i >= 0 ? list[i + 1] : undefined;
    };
    const textOf = (n: Json): string => (n.nodeType === 3 ? String(n.nodeValue) : n.nodeName === 'STYLE' ? '' : ((n.children ?? []) as Json[]).map(textOf).join(' '));
    const inside = (n: Json, where: '' | 'banner' | 'modal'): void => {
      const cls = attr(n, 'class') ?? '';
      const here = cls.split(' ').includes('banner') ? 'banner' : cls.split(' ').includes('veil') ? 'modal' : where;
      if (n.nodeType === 3 && here) {
        if (here === 'modal') view.modalText += ` ${n.nodeValue}`;
        else view.bannerText += ` ${n.nodeValue}`;
      }
      if (n.nodeName === 'BUTTON' && here) view.buttons.push({ nodeId: n.nodeId, text: textOf(n).trim(), hidden: attr(n, 'hidden') !== undefined, where: here });
      if (n.nodeName === 'INPUT' && here) view.inputs.push(n.nodeId);
      for (const c of (n.children ?? []) as Json[]) inside(c, here);
    };
    const visit = (n: Json): void => {
      for (const s of (n.shadowRoots ?? []) as Json[]) if (s.shadowRootType === 'closed') inside(s, '');
      for (const c of (n.children ?? []) as Json[]) visit(c);
    };
    visit(documentNode);
    view.text = `${view.bannerText} ${view.modalText}`;
    return view;
  }

  async waitUi(test: (v: UiView) => boolean, what: string, timeoutMs = 15_000): Promise<UiView> {
    const end = Date.now() + timeoutMs;
    let last: UiView | null = null;
    while (Date.now() < end) {
      last = await this.ui().catch(() => null);
      if (last && test(last)) return last;
      await sleep(120);
    }
    throw new Error(`timed out waiting for ${what}; warning UI text was: "${(last?.text ?? '').trim().slice(0, 300)}"`);
  }

  /** Click (or hold) the warning button whose label contains `label`. */
  async press(label: string, holdMs = 0): Promise<void> {
    const view = await this.waitUi((v) => v.buttons.some((b) => !b.hidden && b.text.includes(label)), `button "${label}"`);
    const button = view.buttons.find((b) => !b.hidden && b.text.includes(label)) as UiButton;
    await this.clickNode(button.nodeId, holdMs);
  }
}

/** Temporary folders of this test start with this; leftovers of a killed run are removed at the next start. */
const PREFIX = 'safetycatch-browser-smoke-';

interface Launched {
  proc: ChildProcess;
  cdp: Cdp;
  /** The browser's temporary folder: closing the browser tree and deleting it also happens on Ctrl+C or a crash. */
  run: BrowserRun;
  extensionId: string;
  how: string;
}

/**
 * Find OUR service worker and return the extension id. Browsers ship built-in extensions with
 * service workers of their own (some are also called background.js), so each candidate is asked
 * for its manifest name.
 */
async function waitForExtension(cdp: Cdp): Promise<string> {
  const notOurs = new Set<string>();
  for (let i = 0; i < 80; i++) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const workers = (targetInfos as Json[]).filter((t) => t.type === 'service_worker' && String(t.url).startsWith('chrome-extension://') && !notOurs.has(String(t.targetId)));
    for (const worker of workers) {
      try {
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
        const r = await cdp.send('Runtime.evaluate', { expression: 'chrome.runtime.getManifest().short_name', returnByValue: true }, sessionId);
        await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
        if (r.result?.value === 'SafetyCatch') return String(worker.url).split('/')[2] as string;
        notOurs.add(String(worker.targetId));
      } catch {
        // the worker went away while we looked; try again on the next round
      }
    }
    await sleep(150);
  }
  return '';
}

async function launch(browser: string, withExtension: boolean): Promise<Launched> {
  const maps = [...DEVICE_HOSTS, ...PLATFORM_HOSTS, PASTE_HOST].map((h) => `MAP ${h} 127.0.0.1`);
  const base = [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-search-engine-choice-screen',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-default-apps',
    '--window-size=1280,900',
    ...(pagesPort > 0 ? [`--unsafely-treat-insecure-origin-as-secure=http://${PASTE_HOST}:${pagesPort}`] : []),
    `--host-resolver-rules=${[...maps, 'MAP * ~NOTFOUND', 'EXCLUDE localhost', 'EXCLUDE 127.0.0.1'].join(', ')}`,
  ];
  const sideLoad = ['--load-extension=' + extensionDir, '--disable-features=DisableLoadExtensionCommandLineSwitch'];
  const attempts: Array<{ how: string; pipe: boolean; args: string[] }> = withExtension
    ? [
        { how: 'Extensions.loadUnpacked', pipe: true, args: [...base, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging'] },
        { how: '--load-extension (debugging pipe)', pipe: true, args: [...base, '--remote-debugging-pipe', ...sideLoad] },
        { how: '--load-extension (debugging port)', pipe: false, args: [...base, '--remote-debugging-port=0', ...sideLoad] },
      ]
    : [{ how: 'no extension', pipe: true, args: [...base, '--remote-debugging-pipe'] }];
  let lastError = '';
  for (const attempt of attempts) {
    const run = newBrowserRun(PREFIX, browser);
    const profile = join(run.work, 'profile');
    const proc = spawn(browser, [...attempt.args, `--user-data-dir=${profile}`, 'about:blank'], { stdio: attempt.pipe ? ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] : 'ignore' });
    run.started(proc);
    try {
      const cdp = attempt.pipe ? Cdp.overPipe(proc.stdio[3] as Writable, proc.stdio[4] as Readable) : await Cdp.overSocket(await debuggingAddress(profile));
      await Promise.race([cdp.send('Browser.getVersion'), sleep(20_000).then(() => Promise.reject(new Error('browser did not answer')))]);
      let extensionId = '';
      if (withExtension) {
        if (attempt.how === 'Extensions.loadUnpacked') extensionId = String((await cdp.send('Extensions.loadUnpacked', { path: extensionDir })).id ?? '');
        const seen = await waitForExtension(cdp);
        if (!seen) throw new Error('the extension service worker did not start');
        extensionId = extensionId || seen;
      }
      return { proc, cdp, run, extensionId, how: attempt.how };
    } catch (e) {
      lastError += `${lastError ? '; ' : ''}${attempt.how}: ${(e as Error).message}`;
      proc.kill();
      await endProcess(proc);
      run.cleanUp();
    }
  }
  throw new Error(lastError);
}

/** With --remote-debugging-port=0 the browser writes the port it chose into its profile folder. */
async function debuggingAddress(profile: string): Promise<string> {
  const file = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100; i++) {
    if (existsSync(file)) {
      const parts = readFileSync(file, 'utf8').split(String.fromCharCode(10)).map((x) => x.trim());
      if (parts[0] && parts[1]) return 'ws://127.0.0.1:' + parts[0] + parts[1];
    }
    await sleep(200);
  }
  throw new Error('the browser did not open a debugging port');
}

/** End the browser we started (and only that one) and wait until it is really gone. */
async function endProcess(proc: ChildProcess): Promise<void> {
  const gone = new Promise<void>((resolve) => (proc.exitCode !== null ? resolve() : proc.once('exit', () => resolve())));
  await Promise.race([gone, sleep(4000)]);
  if (proc.exitCode === null && proc.pid !== undefined) {
    // On Windows a plain kill can leave the browser's child processes behind: end the whole tree.
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    else proc.kill('SIGKILL');
    await Promise.race([gone, sleep(4000)]);
  }
}

async function stop(l: Launched): Promise<void> {
  await Promise.race([l.cdp.send('Browser.close').catch(() => undefined), sleep(3000)]);
  await endProcess(l.proc);
  // Ends any browser process still using the folder (the whole tree), then deletes the folder.
  const left = l.run.cleanUp();
  if (left.length > 0) console.error(`Cleanup problem: ${left.join('; ')}`);
}

const median = (list: number[]): number => {
  const s = [...list].sort((a, b) => a - b);
  return s.length === 0 ? 0 : (s[Math.floor(s.length / 2)] as number);
};

/** Median page-load timings (ms) of the performance page over `runs` loads. */
async function measure(l: Launched, port: number, runs: number): Promise<{ dcl: number; load: number }> {
  const tab = await Tab.open(l.cdp);
  const dcl: number[] = [];
  const load: number[] = [];
  for (let i = 0; i < runs + 3; i++) {
    await tab.goto(`http://localhost:${port}/perf.html?run=${i}`);
    await sleep(60);
    const t = await tab.ev<{ dcl: number; load: number }>(`(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd }; })()`);
    if (i >= 3) {
      dcl.push(t.dcl);
      load.push(t.load);
    }
  }
  return { dcl: median(dcl), load: median(load) };
}

interface BusyCost {
  /** CPU time spent in the extension's own code (sampled profile), ms. */
  own: number;
  task: number;
  layout: number;
  layouts: number;
  script: number;
}

/**
 * Main-thread cost on a page that keeps changing (perf.html?busy=1) over `seconds`: time in tasks, in layout, in
 * scripts, and the number of layouts (Performance.getMetrics; content scripts run on the same thread). Median of `runs`.
 */
interface CpuProfile {
  nodes: Array<{ id: number; callFrame: { url: string; functionName?: string; lineNumber?: number; columnNumber?: number } }>;
  samples?: number[];
  timeDeltas?: number[];
}

/** Milliseconds of samples whose top frame is extension code. */
function ownTime(p: CpuProfile): number {
  const mine = new Set(p.nodes.filter((n) => n.callFrame.url.startsWith('chrome-extension://')).map((n) => n.id));
  const samples = p.samples ?? [];
  const deltas = p.timeDeltas ?? [];
  let us = 0;
  for (let i = 1; i < samples.length; i++) if (mine.has(samples[i - 1] as number)) us += deltas[i] ?? 0;
  return us / 1000;
}

/** The extension functions that used the most CPU, for finding what a change made slower (`--busy-only`). */
function ownTop(p: CpuProfile, count: number): string[] {
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const cost = new Map<string, number>();
  const samples = p.samples ?? [];
  const deltas = p.timeDeltas ?? [];
  for (let i = 1; i < samples.length; i++) {
    const f = byId.get(samples[i - 1] as number)?.callFrame;
    if (!f || !f.url.startsWith('chrome-extension://')) continue;
    const key = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()}:${(f.lineNumber ?? 0) + 1}:${f.columnNumber ?? 0}`;
    cost.set(key, (cost.get(key) ?? 0) + (deltas[i] ?? 0) / 1000);
  }
  return [...cost.entries()].sort((a, b) => b[1] - a[1]).slice(0, count).map(([k, v]) => `${v.toFixed(1)} ms  ${k}`);
}

async function measureBusy(l: Launched, port: number, runs: number, seconds: number): Promise<BusyCost> {
  const all: BusyCost[] = [];
  for (let i = 0; i < runs; i++) {
    const tab = await Tab.open(l.cdp);
    await tab.send('Performance.enable', { timeDomain: 'threadTicks' });
    await tab.send('Profiler.enable');
    await tab.send('Profiler.setSamplingInterval', { interval: 100 });
    await tab.send('Profiler.start');
    await tab.goto(`http://localhost:${port}/perf.html?busy=1&run=${i}`);
    await sleep(seconds * 1000);
    const { profile } = (await tab.send('Profiler.stop')) as { profile: CpuProfile };
    const { metrics } = (await tab.send('Performance.getMetrics')) as { metrics: Array<{ name: string; value: number }> };
    const m = (name: string): number => metrics.find((x) => x.name === name)?.value ?? 0;
    if (BUSY_ONLY) console.log(`BUSY  run ${i + 1}: own ${ownTime(profile).toFixed(1)} ms\n        ${ownTop(profile, 10).join('\n        ')}`);
    all.push({ own: ownTime(profile), task: m('TaskDuration') * 1000, layout: m('LayoutDuration') * 1000, layouts: m('LayoutCount'), script: m('ScriptDuration') * 1000 });
    await l.cdp.send('Target.closeTarget', { targetId: tab.targetId });
  }
  const med = (k: keyof BusyCost): number => median(all.map((x) => x[k]));
  return { own: med('own'), task: med('task'), layout: med('layout'), layouts: med('layouts'), script: med('script') };
}

async function main(): Promise<void> {
  if (!existsSync(join(extensionDir, 'manifest.json'))) throw new Error('Run `npm run build` first');
  const found = browsers();
  if (found.length === 0) throw new Error('No Chrome or Edge found. Set BROWSER=edge, BROWSER=chrome or BROWSER=/path/to/browser');
  const removed = removeLeftovers(PREFIX, found[0] as string);
  if (removed > 0) console.log(`Removed ${removed} leftover smoke-test folder(s) from an earlier run.`);
  const pages = await startPages(0);
  const port = pages.port;
  pagesPort = port;
  if (LOAD_ONLY) {
    const browser = found[0] as string;
    for (let round = 1; round <= 2; round++) {
      const without = await launch(browser, false);
      const a = await measure(without, port, 15);
      await stop(without);
      const withExt = await launch(browser, true);
      const b = await measure(withExt, port, 15);
      await stop(withExt);
      console.log(`LOAD  round ${round}: DOMContentLoaded without ${a.dcl.toFixed(1)} with ${b.dcl.toFixed(1)} added ${(b.dcl - a.dcl).toFixed(1)} ms; load without ${a.load.toFixed(1)} with ${b.load.toFixed(1)} added ${(b.load - a.load).toFixed(1)} ms`);
    }
    await pages.close();
    process.exit(0);
  }
  if (BUSY_ONLY) {
    const withExt = await launch(found[0] as string, true);
    await measureBusy(withExt, port, 2, 20);
    await stop(withExt);
    await pages.close();
    process.exit(0);
  }
  const site = `http://localhost:${port}`;
  const results: string[] = [];
  let failed = 0;
  const check = (name: string, ok: boolean, detail = ''): void => {
    results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`);
    if (!ok) failed++;
    if (VERBOSE) console.log(results[results.length - 1]);
  };
  /** When a group fails, ask the service worker directly so the report says whether it was reachable. */
  let diagnose: () => Promise<string> = async () => '';
  /** Run one group of checks; an exception fails the group but lets the others run. */
  const group = async (name: string, body: () => Promise<void>): Promise<void> => {
    if (ONLY !== '' && !name.includes(ONLY)) return;
    const started = Date.now();
    try {
      await body();
    } catch (e) {
      check(`${name}: completed`, false, `${(e as Error).message}
        ${await diagnose().catch((d) => `diagnosis failed: ${(d as Error).message}`)}`);
    }
    if (VERBOSE) console.log(`      (${name}: ${Date.now() - started} ms)`);
  };

  let launched: Launched | null = null;
  let launchError = '';
  let usedBrowser = '';
  for (const browser of found) {
    try {
      launched = await launch(browser, true);
      results.push(`INFO  browser: ${browser}`);
      usedBrowser = browser;
      break;
    } catch (e) {
      launchError += `\n  ${browser}: ${(e as Error).message}`;
      results.push(`INFO  could not use ${browser}: ${(e as Error).message}`);
    }
  }
  if (!launched) {
    await pages.close();
    throw new Error(`Could not load the extension into any browser:${launchError}`);
  }
  const l = launched;
  const { cdp } = l;
  // Never hang: if the browser stops answering (for example on a machine that is out of memory),
  // report what was done so far, close the browser and fail.
  const watchdog = setTimeout(() => {
    for (const line of results) console.log(line);
    console.log(`Smoke test FAILED: no result after ${LIMIT_MS / 1000} seconds (the browser stopped answering).`);
    void endProcess(l.proc).then(() => process.exit(1));
    l.proc.kill();
  }, LIMIT_MS);
  const version = await cdp.send('Browser.getVersion');
  results.push(`INFO  ${version.product}, extension loaded with ${l.how}, id ${l.extensionId}`);

  try {
    // Watch the service worker for uncaught errors.
    const { targetInfos } = await cdp.send('Target.getTargets');
    const worker = (targetInfos as Json[]).find((t) => t.type === 'service_worker' && String(t.url).includes(l.extensionId));
    if (worker) {
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
      await cdp.send('Runtime.enable', {}, sessionId);
    }
    cdp.extensionId = l.extensionId;
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    check('extension loads and its service worker starts', l.extensionId.length === 32);

    const tab = await Tab.open(cdp);
    const NOTE = 'SafetyCatch removed a risky command';
    /** Ask the service worker for its state from an extension page; reports how long the answer took. */
    const probeWorker = async (): Promise<string> => {
      const probe = await Tab.open(cdp);
      try {
        const opened = await probe.goto(`chrome-extension://${l.extensionId}/options.html`, 8000);
        const where = await probe.ev<string>('location.href + " | runtime: " + (typeof chrome !== "undefined" && !!chrome.runtime && !!chrome.runtime.sendMessage)');
        if (!opened || !where.endsWith('true')) return `could not open the options page (loaded: ${opened}, at ${where})`;
        const t0 = Date.now();
        const answer = await probe.ev<string>(`Promise.race([chrome.runtime.sendMessage({ type: 'get-state', url: '' }).then((r) => 'answered ' + (r && r.ok), (e) => 'rejected: ' + e.message), new Promise((done) => setTimeout(() => done('NO ANSWER in 10 s'), 10000))])`);
        return `${answer} after ${Date.now() - t0} ms`;
      } finally {
        await cdp.send('Target.closeTarget', { targetId: probe.targetId }).catch(() => undefined);
      }
    };
    diagnose = async (): Promise<string> => `service worker probe: ${await probeWorker()}; extension console: ${cdp.notes.slice(-3).join(' | ') || 'nothing'}`;
    // Warm-up: make sure the service worker has started (and loaded its language file) before timing-sensitive checks.
    results.push(`INFO  service worker warm-up: ${await probeWorker()}`);
    const noUi = async (): Promise<boolean> => (await tab.ui()).text.trim() === '';
    // The clipboard is read back the way a person would use it: a real paste into a text box in another tab.
    const clipTab = await Tab.open(cdp);
    if (!(await clipTab.goto(`http://127.0.0.1:${port}/clip.html`))) throw new Error('could not open the clipboard helper page');
    const readClipboard = async (): Promise<string> => {
      await clipTab.ev('(() => { const a = document.getElementById("a"); a.value = ""; a.focus(); return true; })()');
      await clipTab.paste();
      await sleep(150);
      return clipTab.ev<string>('document.getElementById("a").value');
    };

    const routes: string[] = [];
    await group('paste guard', async () => {
      await tab.goto(`${site}/fake-captcha.html`);
      const command = await tab.ev<string>('window.testCommand()');
      await tab.click('#verify');
      const view = await tab.waitUi((v) => v.modalText.includes('secretly copied'), 'the paste warning');
      const clip = await readClipboard();
      check('fake CAPTCHA (clipboard API): clipboard is replaced by a harmless note', clip.startsWith(NOTE) && !clip.includes('Write-Output'), `clipboard: ${clip.slice(0, 120)}`);
      check('fake CAPTCHA: full-page warning explains what happened', view.modalText.includes('localhost') && view.modalText.includes('Real websites never ask'), view.modalText.slice(0, 200));
      check('fake CAPTCHA: the copied command is shown as text in the warning', view.modalText.includes("Write-Output 'SafetyCatch test"), view.modalText.slice(0, 400));
      await tab.shot('paste-warning');
      check('fake CAPTCHA: the page was told the copy worked (no retry signal)', (await tab.ev<string>('document.getElementById("status").textContent')).includes('copied'));
      // A hostile page tries to dismiss the warning with synthetic events.
      await tab.ev(`(() => { const host = document.documentElement.lastElementChild; for (const type of ['click', 'pointerdown', 'pointerup', 'keydown']) host.dispatchEvent(new MouseEvent(type, { bubbles: true, composed: true, clientX: 300, clientY: 300 })); host.click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
      await sleep(200);
      check('synthetic events from the page cannot dismiss the warning', (await tab.ui()).modalText.includes('secretly copied'));
      await tab.ev('document.documentElement.lastElementChild.remove(), true');
      await sleep(700);
      check('the warning comes back if the page removes it', (await tab.ui()).modalText.includes('secretly copied'));
      await tab.press('Keep it removed');
      await sleep(250);
      check('"Keep it removed" closes the warning and leaves the note', (await noUi()) && (await readClipboard()).startsWith(NOTE));

      await tab.click('#verify');
      await tab.waitUi((v) => v.modalText.includes('secretly copied'), 'the paste warning (second time)');
      await tab.press('Hold to put the command back', 300);
      await sleep(300);
      check('a short press on the hold button does nothing', (await readClipboard()).startsWith(NOTE) && (await tab.ui()).modalText.includes('secretly copied'));
      await tab.press('Hold to put the command back', 1900);
      await sleep(400);
      check('press-and-hold restores the command and closes the warning', (await readClipboard()) === command && (await noUi()), `clipboard: ${(await readClipboard()).slice(0, 80)}`);

      // 0.9: the last two reach a new frame without touching the frame element. Either the browser has already put
      // the hooks into that frame (then the command itself is checked) or the "clipboard changed" check catches it.
      const ways: Record<string, string> = { exec: 'execCommand', event: 'copy-event handler', frame: 'fresh iframe', index: 'frame written as HTML and reached as window[n]', again: 'frame taken out and put back' };
      for (const via of Object.keys(ways)) {
        await tab.goto(`${site}/fake-captcha.html?via=${via}`);
        await tab.click('#verify');
        const seen = await tab.waitUi((v) => v.modalText.includes('secretly copied') || v.modalText.includes('wants you to paste a command'), `the paste warning (${via})`);
        if (via === 'index' || via === 'again') routes.push(`${via}: ${seen.modalText.includes('secretly copied') ? 'the hooks were already in the new frame' : 'caught by the clipboard-change check'}`);
        const now = await readClipboard();
        check(`fake CAPTCHA (${ways[via]}): neutralised and warned`, now.startsWith(NOTE), `clipboard: ${now.slice(0, 120)}`);
        await tab.press('Keep it removed');
        await sleep(150);
      }
    });

    await group('warning that a page tries to freeze or cover', async () => {
      for (const [after, what] of [['inert', 'freezes the whole page (inert)'], ['modal', 'opens its own modal dialog over everything']] as const) {
        await tab.goto(`${site}/fake-captcha.html?after=${after}`);
        await tab.click('#verify');
        await tab.waitUi((v) => v.modalText.includes('secretly copied'), `the paste warning (${after})`);
        const end = Date.now() + 5000;
        while (Date.now() < end && (await tab.ev<string>('String(document.body.dataset.after)')) === 'undefined') await sleep(100);
        await sleep(900); // longer than the warning's own 400 ms check
        const onTop = await tab.ev<string>('(() => { const e = document.elementFromPoint(innerWidth / 2, innerHeight / 2); return e ? (e.id || e.tagName) : "nothing"; })()');
        await tab.press('Keep it removed');
        await sleep(400);
        const left = (await tab.ui()).modalText.trim();
        check(`a page that ${what} after the warning: the warning stays on top and its button still works`, left === '' && onTop !== 'cover', `on top at the centre: ${onTop}; warning still open: ${left !== ''}; page said: ${await tab.ev<string>('String(document.body.dataset.after)')}`);
      }
    });

    await group('paste guard: a copy made behind the hooks', async () => {
      results.push(`INFO  new frames reached without the frame element: ${routes.join('; ')}`);
      await tab.goto(`${site}/fake-captcha.html?show=1`);
      if (!(await tab.ev<boolean>('"onclipboardchange" in navigator.clipboard'))) {
        results.push('SKIP  copy behind the hooks: this browser does not report clipboard changes');
        return;
      }
      const command = await tab.ev<string>('window.testCommand()');
      await sleep(400);
      // The write is made from a separate script world of the page, where no hook exists: the extension can only
      // learn from the browser that the clipboard changed.
      await tab.evBehindHooks(`navigator.clipboard.writeText(${JSON.stringify(command)}).then(() => true)`);
      const wall = await tab.waitUi((v) => v.modalText.includes('wants you to paste a command'), 'the warning after a copy behind the hooks');
      await sleep(300);
      const now = await readClipboard();
      check('a copy made behind the hooks on a page that shows paste-and-run steps: cleared and warned', now.startsWith(NOTE) && wall.modalText.includes('get around clipboard protection'), `clipboard: ${now.slice(0, 100)} | ${wall.modalText.slice(0, 200)}`);
      await tab.press('Keep it removed');
      await sleep(200);

      // 0.10: the steps sit inside a closed shadow root; they are still read
      await tab.goto(`${site}/fake-captcha.html?show=1&root=closed`);
      await sleep(400);
      await tab.evBehindHooks(`navigator.clipboard.writeText(${JSON.stringify(command)}).then(() => true)`);
      const inRoot = await tab.waitUi((v) => v.modalText.includes('wants you to paste a command'), 'the warning when the steps are in a closed shadow root').then(() => true, () => false);
      check('paste-and-run steps inside a closed shadow root are still read', inRoot && (await readClipboard()).startsWith(NOTE));
      if (inRoot) await tab.press('Keep it removed');
      await sleep(200);

      // The same hidden write on a page without such steps is none of our business.
      await tab.goto(`${site}/clip.html`);
      await sleep(300);
      await tab.evBehindHooks(`navigator.clipboard.writeText('plain text copied behind the hooks').then(() => true)`);
      await sleep(2500);
      check('a copy made behind the hooks on an ordinary page is left alone', (await readClipboard()) === 'plain text copied behind the hooks' && (await noUi()), await readClipboard());
    });

    await group('paste guard: clipboard function taken from a new window', async () => {
      await tab.goto(`${site}/fake-captcha.html?via=popup`);
      await tab.click('#verify');
      await sleep(1500);
      const status = await tab.ev<string>('document.getElementById("status").textContent');
      const view = await tab.ui();
      if (!view.modalText.includes('wants you to paste a command') && !view.modalText.includes('secretly copied')) {
        const now = await readClipboard();
        // A browser that opens no window here, or refuses the write because the page lost focus, copies nothing.
        if (now === (await tab.ev<string>('window.testCommand()'))) check('fake CAPTCHA (new window): neutralised and warned', false, `the command reached the clipboard; page says: ${status}`);
        else results.push(`SKIP  fake CAPTCHA (new window): this browser did not let the test page copy through a new window (${status || 'no status'})`);
        return;
      }
      const now = await readClipboard();
      check('fake CAPTCHA (new window): neutralised and warned', now.startsWith(NOTE), `clipboard: ${now.slice(0, 120)}`);
      await tab.press('Keep it removed');
      await sleep(150);
    });

    // 0.14.0 (round-2 audit C11): the new window writes with its own clipboard function and closes
    await group('paste guard: written from a new window the page opened', async () => {
      await tab.goto(`${site}/fake-captcha.html?via=popupwrite`);
      await tab.click('#verify');
      await sleep(1500);
      const status = await tab.ev<string>('document.getElementById("status").textContent');
      const view = await tab.ui();
      if (!view.modalText.includes('wants you to paste a command') && !view.modalText.includes('secretly copied')) {
        const now = await readClipboard();
        if (now === (await tab.ev<string>('window.testCommand()'))) check('fake CAPTCHA (written from a new window): neutralised and warned', false, `the command reached the clipboard; page says: ${status}`);
        else results.push(`SKIP  fake CAPTCHA (written from a new window): this browser did not let the test page copy from a new window (${status || 'no status'})`);
        return;
      }
      const now = await readClipboard();
      check('fake CAPTCHA (written from a new window): neutralised and warned', now.startsWith(NOTE), `clipboard: ${now.slice(0, 120)}`);
      await tab.press('Keep it removed');
      await sleep(150);
    });

    await group('paste guard on a plain-http page', async () => {
      // Without https there is no navigator.clipboard: the page must use execCommand, and so must our harmless note.
      let opened = false;
      for (const host of DEVICE_HOSTS) {
        if ((await tab.goto(`http://${host}:${port}/fake-captcha.html?via=exec`, 6000)) && (await tab.ev<boolean>('window.isSecureContext === false && !navigator.clipboard'))) {
          opened = true;
          break;
        }
      }
      if (!opened) {
        results.push('SKIP  paste guard on a plain-http page: the browser forces https for every stand-in host name');
        return;
      }
      await tab.click('#verify');
      await tab.waitUi((v) => v.modalText.includes('secretly copied'), 'the paste warning (plain http)');
      const now = await readClipboard();
      check('fake CAPTCHA on a plain-http page (no clipboard API): neutralised with execCommand and warned', now.startsWith(NOTE), `clipboard: ${now.slice(0, 120)}`);
      await tab.press('Keep it removed');
    });

    await group('benign copy', async () => {
      await tab.goto(`${site}/fake-captcha.html`);
      await tab.click('#benign');
      await sleep(500);
      check('benign copy (plain sentence) is untouched and shows no warning', (await readClipboard()) === 'Hello from the SafetyCatch test page.' && (await noUi()));
      await tab.click('#link');
      await sleep(500);
      check('benign copy (a link) is untouched and shows no warning', (await readClipboard()) === 'https://example.com/some/page?x=1' && (await noUi()));

      // 0.9: the "clipboard changed" check must not fire for copies that came through the hooks or from the person,
      // even on a page that shows paste-and-run steps.
      await tab.goto(`${site}/fake-captcha.html?show=1`);
      await sleep(400);
      await tab.click('#benign');
      await sleep(2300);
      check('benign copy on a page showing paste-and-run steps: a copy button is left alone', (await readClipboard()) === 'Hello from the SafetyCatch test page.' && (await noUi()), (await tab.ui()).modalText.slice(0, 160));
      await tab.ev('(() => { getSelection().selectAllChildren(document.querySelector("h1")); return true; })()');
      await tab.copy();
      await sleep(2300);
      check('benign copy on a page showing paste-and-run steps: Ctrl+C of selected text is left alone', (await readClipboard()) === 'Verify you are human' && (await noUi()), `${await readClipboard()} | ${(await tab.ui()).modalText.slice(0, 160)}`);
    });

    await group('look-alike sign-in', async () => {
      await tab.goto(`${site}/lookalike-login.html`);
      const banner = await tab.waitUi((v) => v.bannerText.includes('fake PayPal'), 'the look-alike banner');
      await tab.shot('lookalike-banner');
      check('look-alike page: banner names the brand and the real address', banner.bannerText.includes('paypal.com') && banner.bannerText.includes('localhost'), banner.bannerText.slice(0, 300));
      await tab.click('#password');
      const modal = await tab.waitUi((v) => v.modalText.includes('fake PayPal'), 'the look-alike warning');
      await tab.shot('lookalike-warning');
      check('look-alike page: focusing the password field shows a full-page warning', modal.modalText.includes('The real PayPal address is paypal.com'), modal.modalText.slice(0, 300));
      await tab.press('Hold to stay and type anyway', 1900);
      await sleep(300);
      await tab.click('#password');
      await tab.type('a');
      await sleep(150);
      check('look-alike page: after a deliberate hold, typing works', (await tab.ev<string>('document.getElementById("password").value')) === 'a');
      // A fresh visit in a new tab (no earlier decision for that tab): typing is stopped first.
      const other = await Tab.open(cdp);
      await other.goto(`${site}/lookalike-login.html`);
      await other.waitUi((v) => v.bannerText.includes('fake PayPal'), 'the look-alike banner (new tab)');
      await other.ev('document.getElementById("password").focus(), true');
      await sleep(300);
      await other.type('z');
      await sleep(200);
      check('look-alike page: typing a password is stopped until the person decides', (await other.ev<string>('document.getElementById("password").value')) === '' && (await other.ui()).modalText.includes('fake PayPal'));
      await cdp.send('Target.closeTarget', { targetId: other.targetId });

      // 0.10: the same form inside a shadow root, which the page's ordinary text and searches do not reach
      for (const mode of ['open', 'closed']) {
        const hidden = await Tab.open(cdp);
        await hidden.goto(`${site}/lookalike-login.html?root=${mode}`);
        const seen = await hidden.waitUi((v) => v.bannerText.includes('fake PayPal'), `the look-alike banner (${mode} shadow root)`).then(() => true, () => false);
        check(`look-alike page in ${mode === 'open' ? 'an open' : 'a closed'} shadow root: the form and the brand name are found`, seen, (await hidden.ui()).text.slice(0, 200));
        await hidden.ev('window.testPassword.focus(), true');
        await sleep(300);
        await hidden.type('z');
        await sleep(250);
        check(`look-alike page in ${mode === 'open' ? 'an open' : 'a closed'} shadow root: typing a password is stopped`, (await hidden.ev<string>('window.testPassword.value')) === '' && (await hidden.ui()).modalText.includes('fake PayPal'), `value: ${await hidden.ev<string>('window.testPassword.value')}`);
        await cdp.send('Target.closeTarget', { targetId: hidden.targetId });
      }
    });

    await group('AI-chat paste guard', async () => {
      // Add localhost to the AI chat sites through the real options page.
      await tab.goto(`chrome-extension://${l.extensionId}/options.html`);
      await tab.ev(`new Promise((done) => { const wait = () => document.getElementById('ai-sites').value.includes('chatgpt.com') ? done(true) : setTimeout(wait, 50); wait(); })`);
      await tab.ev(`(() => { const a = document.getElementById('ai-sites'); a.value += '\\nlocalhost'; document.getElementById('ai-save').click(); return true; })()`);
      let sites: string[] = [];
      for (let i = 0; i < 40 && !sites.includes('localhost'); i++) {
        await sleep(150);
        sites = await tab.ev<string[]>('chrome.storage.local.get("settings").then((s) => (s.settings ? s.settings.aiSites : []))');
      }
      check('options page: AI chat site list can be edited and saved', sites.includes('localhost') && sites.includes('chatgpt.com'), JSON.stringify(sites));
      check('options page: lists what is stored', (await tab.ev<string>('document.body.innerText')).includes('Never stored'));

      await tab.goto(`${site}/ai-chat.html`);
      await tab.click('#fake');
      await sleep(300);
      for (const [selector, read, name] of [
        ['#rich', 'document.getElementById("rich").textContent', 'rich editor'],
        ['#plain', 'document.getElementById("plain").textContent', 'plain contenteditable'],
        ['#area', 'document.getElementById("area").value', 'text area'],
      ] as const) {
        await tab.click(selector);
        await tab.paste();
        const view = await tab.waitUi((v) => v.modalText.includes('seems to contain secrets'), `the secrets dialog (${name})`);
        if (selector === '#rich') check('AI chat: the dialog names the kind of secret without showing it', view.modalText.includes('GitHub token') && !view.modalText.includes('A1b2C3d4E5f6G7h8I9j0'), view.modalText.slice(0, 300));
        await tab.press('Paste with secrets hidden');
        await sleep(350);
        const value = await tab.ev<string>(read);
        check(`AI chat (${name}): the secret is redacted in what gets pasted`, value.includes('[REDACTED:github-token]') && !value.includes('ghp_') && value.includes('Please debug this config'), value.slice(0, 160));
      }
      await tab.ev('document.getElementById("area").value = "", true');
      await tab.click('#area');
      await tab.paste();
      await tab.waitUi((v) => v.modalText.includes('seems to contain secrets'), 'the secrets dialog (cancel)');
      await tab.press('Cancel');
      await sleep(250);
      check('AI chat: "Cancel" pastes nothing', (await tab.ev<string>('document.getElementById("area").value')) === '' && (await noUi()));
      await tab.click('#clean');
      await sleep(300);
      await tab.click('#area');
      await tab.paste();
      await sleep(500);
      check('AI chat: text without secrets pastes normally, no dialog', (await tab.ev<string>('document.getElementById("area").value')).includes('summarise the plot') && (await noUi()));
    });

    await group('risky download', async () => {
      const downloads = mkdtempSync(join(tmpdir(), 'safetycatch-browser-dl-'));
      await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
      await tab.goto(`${site}/download.html`);
      await tab.click('#plain');
      await sleep(1200);
      const before = ((await cdp.send('Target.getTargets')).targetInfos as Json[]).filter((t) => String(t.url).includes('/download.html?id='));
      check('ordinary download (notes.txt): no question asked', before.length === 0);
      await tab.click('#risky');
      let prompt: Json = null;
      for (let i = 0; i < 100 && !prompt; i++) {
        await sleep(150);
        prompt = ((await cdp.send('Target.getTargets')).targetInfos as Json[]).find((t) => t.type === 'page' && String(t.url).includes(`${l.extensionId}/download.html?id=`)) ?? null;
      }
      let seen = '';
      if (!prompt) {
        // Say what the browser did instead (for example blocked the file itself before any extension saw it).
        const targets = ((await cdp.send('Target.getTargets')).targetInfos as Json[]).filter((t) => String(t.url).includes(l.extensionId)).map((t) => `${t.type} ${String(t.url).split('/').slice(3).join('/')}`);
        const probe = await Tab.open(cdp);
        await probe.goto(`chrome-extension://${l.extensionId}/options.html`, 8000);
        const items = await probe.ev<string>('chrome.storage.session.get("downloads").then((s) => JSON.stringify(Object.values(s.downloads || {}).map((d) => ({ name: d.name, finished: d.finished, decided: d.decided }))))').catch((e) => `unreadable: ${(e as Error).message}`);
        await cdp.send('Target.closeTarget', { targetId: probe.targetId }).catch(() => undefined);
        seen = `extension targets: ${targets.join(', ') || 'none'}; downloads the extension is asking about: ${items}`;
      }
      check('risky download (Invoice_2026.pdf.js): a prompt window opens', prompt !== null, seen);
      if (prompt) {
        const win = await Tab.attach(cdp, prompt.targetId);
        const view = await win.waitUi((v) => v.modalText.includes('This download looks risky'), 'the download prompt');
        check('risky download: the prompt names the file and why', view.modalText.includes('Invoice_2026.pdf.js') && view.modalText.includes('Why this is risky'), view.modalText.slice(0, 300));
        // A file this small can finish before it is paused; the prompt then offers to delete it instead.
        const finished = view.modalText.includes('already finished');
        const safeChoice = finished ? 'Delete the file' : 'Cancel the download';
        await win.press(safeChoice);
        let said = '';
        for (let i = 0; i < 40 && said === ''; i++) {
          await sleep(150);
          said = await win.ev<string>('document.getElementById("done").hidden ? "" : document.getElementById("done").textContent');
        }
        check(`risky download: the safe choice ("${safeChoice}") is carried out and confirmed`, said.includes(finished ? 'The file was deleted' : 'The download was cancelled'), said);
        await cdp.send('Target.closeTarget', { targetId: prompt.targetId }).catch(() => undefined);
      }
      rmSync(downloads, { recursive: true, force: true });
    });

    await group('device-code page', async () => {
      let deviceUrl = '';
      for (const host of DEVICE_HOSTS) {
        const url = `http://${host}:${port}/devicelogin`;
        if ((await tab.goto(url, 6000)) && (await tab.ev<string>('document.title')) === 'Enter code') {
          deviceUrl = url;
          break;
        }
      }
      if (!deviceUrl) {
        results.push('SKIP  device-code page: the browser forces https for every stand-in host name (see docs/MANUAL_TEST.md)');
        return;
      }
      const banner = await tab.waitUi((v) => v.bannerText.includes('Only enter a code here if you started this yourself'), 'the device-code banner');
      check('device-code page opened directly: calm banner, page stays usable', banner.modalText.trim() === '' && banner.bannerText.includes('Microsoft'), banner.bannerText.slice(0, 200));
      await tab.goto(`${site}/from-message.html?to=${encodeURIComponent(deviceUrl)}`);
      await tab.click('#go');
      const wall = await tab.waitUi((v) => v.modalText.includes('Only enter a code here if you started this yourself'), 'the device-code interstitial');
      check('device-code page reached from another site: full-page warning that says where you came from', wall.modalText.includes('You came here from localhost'), wall.modalText.slice(0, 300));
      await tab.press('Hold: I started this on my own device', 1900);
      await sleep(300);
      check('device-code interstitial: a deliberate hold lets the person continue', (await tab.ui()).modalText.trim() === '');
    });

    await group('device-code lure page', async () => {
      // Runs after the plain device-code checks: a hand-out is remembered for 15 minutes and would change them.
      const lureTab = await Tab.open(cdp);
      try {
        // the honest counterpart first: a shop page that copies a discount code and points at no sign-in page
        await lureTab.goto(`${site}/device-lure.html?kind=coupon`);
        await lureTab.click('#get');
        await sleep(1500);
        const shop = await lureTab.ui();
        check('shop page that copies a discount code (same shape as a sign-in code): nothing is shown', (await lureTab.ev<string>('String(document.body.dataset.copied)')) === 'yes' && shop.text.trim() === '', shop.text.slice(0, 200));
        let deviceUrl = '';
        for (const host of DEVICE_HOSTS) {
          const url = `http://${host}:${port}/devicelogin`;
          if ((await lureTab.goto(url, 6000)) && (await lureTab.ev<string>('document.title')) === 'Enter code') {
            deviceUrl = url;
            break;
          }
        }
        if (!deviceUrl) {
          results.push('SKIP  device-code lure page: the browser forces https for every stand-in host name (see docs/MANUAL_TEST.md)');
          return;
        }
        const calm = await lureTab.waitUi((v) => v.bannerText.includes('Only enter a code here if you started this yourself'), 'the device-code banner after a coupon copy');
        check('a copied discount code does not change what a device sign-in page shows later (calm banner)', calm.modalText.trim() === '', calm.modalText.slice(0, 200));
        await lureTab.goto(`${site}/device-lure.html?to=${encodeURIComponent(deviceUrl)}`);
        await lureTab.click('#get');
        const banner = await lureTab.waitUi((v) => v.bannerText.includes('Be careful with the code this page gave you'), 'the device-code lure banner');
        check('device-code lure: a page that copies a code and names a device sign-in page gets a banner', banner.modalText.trim() === '' && banner.bannerText.includes('Enter a code only if'), banner.bannerText.slice(0, 240));
        await lureTab.click('#open');
        const wall = await lureTab.waitUi((v) => v.modalText.includes('Only enter a code here if you started this yourself'), 'the device-code interstitial after a lure');
        check('device-code lure: the sign-in page it leads to shows the full-page warning and says the page gave you a code', wall.modalText.includes('gave you a code a moment ago'), wall.modalText.slice(0, 300));
      } finally {
        await cdp.send('Target.closeTarget', { targetId: lureTab.targetId }).catch(() => undefined);
      }
    });

    await group('fake support alert', async () => {
      await tab.goto(`${site}/fake-support.html`);
      const banner = await tab.waitUi((v) => v.bannerText.includes('This alert is fake'), 'the fake support banner');
      await tab.shot('support-banner');
      check('fake support alert: a banner on a page that says the computer is locked and gives a number', banner.modalText.trim() === '' && banner.bannerText.includes('Do not call the number'), banner.bannerText.slice(0, 200));
      // 0.9: a keyboard lock alone (no full screen yet) is already a trap
      await tab.click('#lock');
      await sleep(600);
      const lock = await tab.ev<string>('String(document.body.dataset.lock)');
      if (lock.startsWith('refused')) {
        results.push(`SKIP  fake support alert with a keyboard lock: ${lock}`);
      } else {
        const keys = await tab.waitUi((v) => v.modalText.includes('This alert is fake'), 'the fake support full-page warning (keyboard lock)');
        check('fake support alert: a page that locks the keyboard gets the full-page warning and the keyboard is given back', keys.modalText.includes('gave the keyboard back'), keys.modalText.slice(0, 240));
        await tab.goto(`${site}/fake-support.html`);
        await tab.waitUi((v) => v.bannerText.includes('This alert is fake'), 'the fake support banner (again)');
      }
      await tab.click('#scan');
      await sleep(600);
      const asked = await tab.ev<string>('String(document.body.dataset.fs)');
      if (asked.startsWith('refused')) {
        // Headless browsers do not grant full screen, so the page never takes over the screen here.
        results.push(`SKIP  fake support alert in full screen: this browser refused full screen (${asked}); see docs/MANUAL_TEST.md`);
        return;
      }
      const wall = await tab.waitUi((v) => v.modalText.includes('This alert is fake'), 'the fake support full-page warning');
      await sleep(500);
      const free = await tab.ev<boolean>('document.fullscreenElement === null');
      check('fake support alert: a page that goes full screen is taken out of it and covered by the warning', free && wall.modalText.includes('out of full screen'), `full screen left: ${free}; ${wall.modalText.slice(0, 200)}`);
    });

    await group('fake sign-in window', async () => {
      await tab.goto(`${site}/drawn-window.html`);
      await sleep(1800);
      check('fake sign-in window: nothing is shown while the drawn window is hidden', await noUi());
      await tab.click('#signin');
      const view = await tab.waitUi((v) => v.modalText.includes('This sign-in window is fake'), 'the fake sign-in window warning');
      check('fake sign-in window: a box drawn by the page with a Google address bar as text gets a full-page warning', view.modalText.includes('accounts.google.com') && view.modalText.includes('dragged outside the browser'), view.modalText.slice(0, 240));
    });

    // 0.14.0 (round-2 audit C5): the drawn window judged by its structure
    await group('fake sign-in window, structure first', async () => {
      // Positive cases wait for the expected warning (slow machines); the quiet cases look after a fixed pause.
      const drawn = async (query: string, expect?: (v: UiView) => boolean): Promise<UiView> => {
        const t = await Tab.open(cdp);
        try {
          await t.goto(`${site}/drawn-window.html?${query}`);
          await t.click('#signin');
          if (expect) return await t.waitUi(expect, `the drawn-window result (${query})`).catch(() => t.ui());
          await sleep(3000);
          return await t.ui();
        } finally {
          await cdp.send('Target.closeTarget', { targetId: t.targetId });
        }
      };
      const split = await drawn('split=3', (v) => v.modalText.includes('This sign-in window is fake'));
      check('fake sign-in window: an address split over several pieces is still read', split.modalText.includes('This sign-in window is fake') && split.modalText.includes('accounts.google.com'), split.text.slice(0, 200));
      const alt = await drawn('alt=1', (v) => v.modalText.includes('This sign-in window is fake'));
      check('fake sign-in window: an address drawn as a picture (alt text) is read', alt.modalText.includes('This sign-in window is fake'), alt.text.slice(0, 200));
      const own = await drawn('own=1', (v) => v.bannerText.includes('may be fake'));
      check('fake sign-in window: an unlisted company address with a padlock over a frame from another site gets a banner', own.modalText.trim() === '' && own.bannerText.includes('may be fake') && own.bannerText.includes('sso.acme-corp.example'), own.text.slice(0, 200));
      const genuine = await drawn('genuine=1');
      const mock = await drawn('mock=1');
      check('fake sign-in window: a frame that really is the shown site, and a marketing picture of a browser, get nothing', genuine.text.trim() === '' && mock.text.trim() === '', `${genuine.text.slice(0, 100)} | ${mock.text.slice(0, 100)}`);
    });

    // 0.14.0 (round-2 audit C4): a sign-in form from another site inside a frame
    await group('sign-in form inside a frame', async () => {
      const t = await Tab.open(cdp);
      try {
        await t.goto(`${site}/framed-login.html`);
        await sleep(1500);
        const rect = JSON.parse(await t.ev<string>('JSON.stringify(document.getElementById("login").getBoundingClientRect())')) as { left: number; top: number };
        await t.mouse(rect.left + 60, rect.top + 25);
        const view = await t.waitUi((v) => v.modalText.includes('fake PayPal'), 'the framed look-alike warning');
        check('framed sign-in form from another site: the top frame shows the full-page warning naming the frame address', view.modalText.includes('127.0.0.1') && view.bannerText.includes('fake PayPal'), view.text.slice(0, 240));
      } finally {
        await cdp.send('Target.closeTarget', { targetId: t.targetId });
      }
      // 0.15.0 (C4): filled by a password manager, with no focus and no typing
      const f = await Tab.open(cdp);
      try {
        await f.goto(`${site}/framed-login.html?fill=1`);
        const view = await f.waitUi((v) => v.modalText.includes('fake PayPal'), 'the framed look-alike warning (filled without focus)');
        let left = 'undefined';
        for (let i = 0; i < 15 && left === 'undefined'; i++) { await sleep(400); left = await f.ev<string>('String(document.body.dataset.framevalue)'); }
        check('framed sign-in form filled by a password manager without focus: the full-page warning shows and the filled password is taken back out', view.modalText.includes('fake PayPal') && left === 'empty', `left ${left}; ${view.text.slice(0, 160)}`);
      } finally {
        await cdp.send('Target.closeTarget', { targetId: f.targetId });
      }
    });

    // 0.14.0 (round-2 audit C7): a scare page with a "repair tool" instead of a number, and an honest game
    await group('fake support alert without a number', async () => {
      const t = await Tab.open(cdp);
      const probe = await Tab.open(cdp);
      try {
        await probe.goto(`chrome-extension://${l.extensionId}/options.html`);
        // only the tab under test has nonumber=1 (an earlier group leaves the main tab, muted, on fake-support.html)
        const mutedOf = async (): Promise<string> => probe.ev<string>(`chrome.tabs.query({}).then((tabs) => String(tabs.filter((x) => (x.url || '').includes('fake-support.html') && (x.url || '').includes('nonumber=1')).map((x) => x.mutedInfo?.muted).join(',')))`);
        await t.goto(`${site}/fake-support.html?nonumber=1&audio=webaudio`);
        await sleep(1500);
        const quiet = (await t.ui()).text.trim() === '';
        await t.click('#lock');
        await sleep(600);
        const lock = await t.ev<string>('String(document.body.dataset.lock)');
        if (lock.startsWith('refused')) {
          results.push(`SKIP  fake support alert without a number: ${lock}`);
          return;
        }
        const wall = await t.waitUi((v) => v.modalText.includes('This alert is fake'), 'the fake support full-page warning (no number)');
        await sleep(500);
        const muted = await mutedOf();
        check('fake support alert without a number: quiet until the page locks the keyboard, then the full-page warning and the tab is muted', quiet && wall.modalText.includes('This alert is fake') && muted === 'true', `quiet ${quiet}; muted ${muted}`);
        // 0.15.0 (C7): the page's Web Audio alarm is suspended while the warning shows, even though the page keeps calling resume()
        await sleep(800);
        const hushed = await t.ev<string>('String(document.body.dataset.audiostate)');
        check('fake support alert: the page\'s Web Audio alarm is suspended while the warning shows', hushed === 'suspended', `audio state ${hushed}`);
        await t.press('Hold: I know this page and trust it', 1900);
        let resumed = 'unknown';
        for (let i = 0; i < 10 && resumed !== 'running'; i++) { await sleep(300); resumed = await t.ev<string>('String(document.body.dataset.audiostate)'); }
        check('fake support alert: "continue" gives the Web Audio back', resumed === 'running', `audio state ${resumed}`);
        // the unmute goes page -> worker -> chrome.tabs; under load it can take a moment
        let unmuted = 'unknown';
        for (let i = 0; i < 10 && unmuted !== 'false'; i++) { await sleep(400); unmuted = await mutedOf(); }
        check('fake support alert: "continue" gives the sound back', unmuted === 'false', `muted ${unmuted}; warning still shown: ${(await t.ui()).modalText.includes('This alert is fake')}`);
        await t.goto(`${site}/fake-support.html?game=1`);
        await sleep(800);
        await t.click('#lock');
        await sleep(2500);
        check('a full-screen game with "locked" in its score line and a keyboard lock: nothing shown', (await t.ui()).text.trim() === '', (await t.ui()).text.slice(0, 160));
      } finally {
        await cdp.send('Target.closeTarget', { targetId: t.targetId });
        await cdp.send('Target.closeTarget', { targetId: probe.targetId });
      }
    });

    await group('sign-in address paste (ConsentFix)', async () => {
      if (!(await tab.goto(`http://${PASTE_HOST}:${port}/code-paste.html`, 6000)) || !(await tab.ev<string>('document.title')).includes('Finish setting up')) {
        results.push(`SKIP  sign-in address paste: ${PASTE_HOST} could not be opened`);
        return;
      }
      await tab.click('#copy-code');
      await tab.click('#area');
      await tab.paste();
      const view = await tab.waitUi((v) => v.modalText.includes('Do not paste this sign-in address'), 'the sign-in address warning');
      check('ConsentFix: pasting a localhost sign-in address with a code into a website is held back and explained', view.modalText.includes(PASTE_HOST) && view.modalText.includes('ConsentFix'), view.modalText.slice(0, 240));
      await tab.press('Do not paste');
      await sleep(300);
      check('ConsentFix: "Do not paste" pastes nothing', (await tab.ev<string>('document.getElementById("area").value')) === '' && (await noUi()));
      await tab.click('#copy-plain');
      await tab.click('#area');
      await tab.paste();
      await sleep(600);
      check('ConsentFix: an ordinary address pastes normally, no dialog', (await tab.ev<string>('document.getElementById("area").value')) === 'https://example.com/settings' && (await noUi()));
      // 0.14.0 (round-2 audit C8): the address inside a sentence ("here it is: ...") is held back too
      await tab.goto(`http://${PASTE_HOST}:${port}/code-paste.html?wrap=1`);
      await tab.click('#copy-code');
      await tab.click('#area');
      await tab.paste();
      const wrapped = await tab.waitUi((v) => v.modalText.includes('Do not paste this sign-in address'), 'the sign-in address warning (inside a sentence)');
      check('ConsentFix: the sign-in address inside a sentence is held back too', wrapped.modalText.includes(PASTE_HOST), wrapped.modalText.slice(0, 200));
      await tab.press('Do not paste');
      await sleep(300);
      await tab.goto(`http://${PASTE_HOST}:${port}/code-paste.html`);

      // 0.8: the page reads the clipboard itself (navigator.clipboard.readText), so there is no paste to hold back
      const origin = `http://${PASTE_HOST}:${port}`;
      const grant = await cdp.send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite'] }).then(() => '', (e: unknown) => String(e instanceof Error ? e.message : JSON.stringify(e)));
      const granted = grant === '';
      if (!granted) {
        results.push(`SKIP  sign-in address read: the browser would not grant clipboard reading to the test page (${grant.slice(0, 120)})`);
        return;
      }
      const readOut = (): Promise<string> => tab.ev<string>('document.getElementById("read-out").textContent');
      await tab.click('#copy-plain');
      await tab.click('#read-clip');
      await sleep(800);
      check('ConsentFix: a page reading an ordinary address from the clipboard gets it, no dialog', (await readOut()) === 'read:https://example.com/settings' && (await noUi()), await readOut());
      await tab.click('#copy-code');
      await tab.click('#read-clip');
      const read = await tab.waitUi((v) => v.modalText.includes('Do not let this page read your sign-in address'), 'the clipboard-read warning');
      check('ConsentFix: a page reading a sign-in address from the clipboard is stopped and explained', read.modalText.includes(PASTE_HOST) && read.modalText.includes('ConsentFix'), read.modalText.slice(0, 240));
      await tab.press('Do not let it read');
      await sleep(400);
      check('ConsentFix: "Do not let it read" gives the page an empty clipboard', (await readOut()) === 'read:' && (await noUi()), await readOut());

      // 0.9: the same through navigator.clipboard.read()
      await tab.click('#copy-plain');
      await tab.click('#read-items');
      await sleep(800);
      check('ConsentFix: a page reading an ordinary address as clipboard items gets it, no dialog', (await readOut()) === 'items:1:https://example.com/settings' && (await noUi()), await readOut());
      await tab.click('#copy-code');
      await tab.click('#read-items');
      const items = await tab.waitUi((v) => v.modalText.includes('Do not let this page read your sign-in address'), 'the clipboard-read warning (items)');
      check('ConsentFix: a page reading a sign-in address as clipboard items is stopped and explained', items.modalText.includes(PASTE_HOST), items.modalText.slice(0, 240));
      await tab.press('Do not let it read');
      await sleep(400);
      check('ConsentFix: "Do not let it read" gives the page no clipboard items', (await readOut()) === 'items:0:' && (await noUi()), await readOut());
    });

    await group('fake click-Allow prompt', async () => {
      await tab.goto(`${site}/fake-allow.html`);
      const before = await tab.ev<string>('Notification.permission');
      if (before !== 'default') {
        results.push(`SKIP  fake click-Allow prompt: notification permission is already "${before}" in this browser (see docs/MANUAL_TEST.md)`);
        return;
      }
      await tab.click('#ask');
      const banner = await tab.waitUi((v) => v.bannerText.includes('Do not press Allow'), 'the fake click-Allow banner');
      const asked = await tab.ev<string>('document.getElementById("answer").textContent');
      check('fake click-Allow prompt: a page that asks for notifications and calls Allow proof of being human gets a banner; the request itself still runs', banner.bannerText.includes('Choose Block') && asked.startsWith('a'), `${asked}; ${banner.bannerText.slice(0, 160)}`);
    });

    // 0.15.0 (C7): the tab playing sound as an extra input
    await group('fake support alert with sound', async () => {
      const t = await Tab.open(cdp);
      const probe = await Tab.open(cdp);
      try {
        await probe.goto(`chrome-extension://${l.extensionId}/options.html`);
        const audible = async (): Promise<string> => probe.ev<string>(`chrome.tabs.query({}).then((tabs) => String(tabs.filter((x) => (x.url || '').includes('play=1')).map((x) => x.audible).join(',')))`);
        await t.goto(`${site}/fake-support.html?audio=webaudio&play=1`);
        const banner = await t.waitUi((v) => v.bannerText.includes('This alert is fake'), 'the fake support banner (before the sound)');
        await t.click('#play');
        let heard = 'false';
        for (let i = 0; i < 10 && heard !== 'true'; i++) { await sleep(300); heard = await audible(); }
        if (heard !== 'true') {
          results.push(`SKIP  fake support alert with sound: this browser never marked the tab as playing sound (${heard})`);
          return;
        }
        // the content script asks again 1.2 s after a click on a page with scare words
        const wall = await t.waitUi((v) => v.modalText.includes('This alert is fake'), 'the fake support full-page warning (sound)');
        check('fake support alert: a support page that starts an alarm sound gets the full-page warning without full screen', banner.modalText.trim() === '' && wall.modalText.includes('This alert is fake'), wall.text.slice(0, 200));
      } finally {
        await cdp.send('Target.closeTarget', { targetId: t.targetId });
        await cdp.send('Target.closeTarget', { targetId: probe.targetId });
      }
    });

    // 0.15.0: the extension pages load the shared design tokens; the colours people see did not change
    await group('shared design tokens', async () => {
      const t = await Tab.open(cdp);
      try {
        await t.goto(`chrome-extension://${l.extensionId}/options.html`);
        await sleep(500);
        const read = (): Promise<string> => t.ev<string>(`(() => { const s = getComputedStyle(document.documentElement); const p = document.createElement('button'); p.style.outlineColor = 'var(--focus)'; document.body.append(p); const o = getComputedStyle(p).outlineColor; p.remove(); return [s.getPropertyValue('--sc-focus').trim(), s.getPropertyValue('--sc-brand').trim(), o, getComputedStyle(document.body).color].join('|'); })()`);
        // Same values as before the tokens file: light focus ring #0b57d0 (now from the tokens), dark #f59e0b (the extension's own).
        const expected = { light: '#0b57d0|#0b5d5b|rgb(11, 87, 208)|rgb(17, 24, 39)', dark: '#8ab4f8|#62cdc7|rgb(245, 158, 11)|rgb(249, 250, 251)' };
        const got: string[] = [];
        for (const scheme of ['light', 'dark'] as const) {
          await t.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
          await sleep(200);
          got.push(`${scheme}: ${await read()}`);
        }
        await t.send('Emulation.setEmulatedMedia', { features: [] });
        check('shared design tokens: the options page loads them, and its focus ring and text colour are unchanged in light and dark', got[0] === `light: ${expected.light}` && got[1] === `dark: ${expected.dark}`, got.join(' / '));
      } finally {
        await cdp.send('Target.closeTarget', { targetId: t.targetId });
      }
    });

    // 0.15.0 (round-4 research-03): hidden instructions for AI assistants
    await group('hidden instructions for AI assistants', async () => {
      const visit = async (query: string, expect?: (v: UiView) => boolean): Promise<UiView> => {
        const t = await Tab.open(cdp);
        try {
          await t.goto(`${site}/hidden-prompt.html?${query}`);
          if (expect) return await t.waitUi(expect, `the hidden-instructions result (${query})`).catch(() => t.ui());
          await sleep(4000);
          return await t.ui();
        } finally {
          await cdp.send('Target.closeTarget', { targetId: t.targetId });
        }
      };
      const found: string[] = [];
      for (const how of ['font0', 'offscreen', 'colour', 'none', 'comment', 'clip']) {
        const v = await visit(`how=${how}`, (x) => x.bannerText.includes('hides instructions for AI assistants'));
        if (v.bannerText.includes('hides instructions for AI assistants') && v.bannerText.includes('passwords') && v.modalText.trim() === '') found.push(how);
      }
      check('hidden instructions: a data ask hidden six ways (zero font, off screen, same colour, display none, comment, 1 px clip) gets a banner each time', found.length === 6, found.join(','));
      const cmd = await visit('how=offscreen&ask=command', (x) => x.modalText.includes('hides instructions for AI assistants'));
      check('hidden instructions: a hidden download-and-run command gets the full-page warning', cmd.modalText.includes('Do not copy or run anything'), cmd.text.slice(0, 240));
      const seen = await visit('how=visible');
      const honest = await visit('how=honest');
      check('hidden instructions: the same words in plain sight, and an honest hidden note for AI agents, get nothing', seen.text.trim() === '' && honest.text.trim() === '', `${seen.text.slice(0, 100)} | ${honest.text.slice(0, 100)}`);
    });

    await group('code-sharing scam', async () => {
      await tab.goto(`${site}/code-relay.html?kind=link`);
      const wall = await tab.waitUi((v) => v.modalText.includes('Do not type this code into WhatsApp'), 'the code-relay full-page warning');
      await tab.shot('code-relay-warning');
      check('code-sharing scam: a "verify to view the photo" page with a code to type into WhatsApp gets the full-page warning', wall.modalText.includes('Linked devices') && wall.modalText.includes('Leave this page'), wall.modalText.slice(0, 200));
      await tab.goto(`${site}/code-relay.html?kind=bank`);
      await sleep(2500);
      const quiet = (await tab.ui()).text.trim() === '';
      await tab.click('#pay');
      await tab.ev('(document.getElementById("code").focus(), true)');
      const bank = await tab.waitUi((v) => v.modalText.includes('Do not type the code your bank sent'), 'the bank-code warning');
      check('code-sharing scam: a toll page is quiet until it asks for the code your bank sent, then warns', quiet && bank.modalText.includes('Apple Pay'), `quiet before: ${quiet}; ${bank.modalText.slice(0, 160)}`);
      await tab.goto(`${site}/code-relay.html?kind=card`);
      await sleep(2500);
      const cardQuiet = (await tab.ui()).text.trim() === '';
      await tab.click('#pay');
      await tab.ev('(document.getElementById("code").focus(), true)');
      const card = await tab.waitUi((v) => v.modalText.includes('Do not type the code your bank sent'), 'the card-then-code warning');
      check('code-sharing scam: a toll page whose card boxes show only placeholders warns once it asks for a code', cardQuiet && card.modalText.includes('Apple Pay'), `quiet before: ${cardQuiet}; ${card.modalText.slice(0, 160)}`);
      await tab.goto(`${site}/code-relay.html?kind=telegram`);
      const tg = await tab.waitUi((v) => v.modalText.includes('Do not type your WhatsApp or Telegram code here'), 'the Telegram-code warning');
      check('code-sharing scam: a fake vote page that wants the Telegram login code gets the full-page warning', tg.modalText.includes('Devices'), tg.modalText.slice(0, 160));
      await tab.goto(`${site}/code-relay.html?kind=honest`);
      await tab.ev('(document.getElementById("code").focus(), true)');
      await sleep(3500);
      const left = (await tab.ui()).text.trim();
      check('code-sharing scam: an ordinary "enter the code we sent" sign-in page stays quiet', left === '', left.slice(0, 160));
    });

    await group('family safety', async () => {
      // Set "someone to ask" and "no continue anyway" through the real options page.
      const setFamily = async (helper: string, strict: boolean): Promise<boolean> => {
        await tab.goto(`chrome-extension://${l.extensionId}/options.html`);
        await tab.ev(`new Promise((done) => { const wait = () => document.getElementById('family-save')?.textContent ? done(true) : setTimeout(wait, 50); wait(); })`);
        await tab.ev(`(() => { document.getElementById('family-helper').value = ${JSON.stringify(helper)}; document.getElementById('family-strict').checked = ${strict}; document.getElementById('family-save').click(); return true; })()`);
        for (let i = 0; i < 40; i++) {
          await sleep(150);
          const saved = await tab.ev<string>('chrome.storage.local.get("settings").then((s) => JSON.stringify([s.settings?.helper ?? "", s.settings?.strict ?? false]))');
          if (saved === JSON.stringify([helper, strict])) return true;
        }
        return false;
      };
      const saved = await setFamily('Sam (07700 900123)', true);
      await tab.goto(`${site}/code-relay.html?kind=link`);
      const wall = await tab.waitUi((v) => v.modalText.includes('Do not type this code into WhatsApp'), 'the code-relay warning with family safety on');
      await tab.shot('family-warning');
      check('family safety: the options page saves a helper; the warning names them and offers no "continue anyway"', saved && wall.modalText.includes('Ask Sam (07700 900123) before you go on') && wall.modalText.includes('Family safety is on') && !wall.modalText.includes('Hold to stay') && wall.modalText.includes('Leave this page'), wall.modalText.slice(0, 300));
      if (SHOTS) {
        await tab.goto(`chrome-extension://${l.extensionId}/options.html`);
        await tab.ev(`new Promise((done) => { const wait = () => document.getElementById('family-helper')?.value ? (document.getElementById('h-family').scrollIntoView(), done(true)) : setTimeout(wait, 50); wait(); })`);
        await tab.shot('options-family');
      }
      check('family safety: switched off again on the options page', await setFamily('', false));
    });

    await group('platform lure', async () => {
      let ok = false;
      for (const host of PLATFORM_HOSTS) {
        if ((await tab.goto(`http://${host}:${port}/help/fix-update`, 6000)) && (await tab.ev<string>('document.title')).includes('fix the update')) {
          ok = true;
          break;
        }
      }
      if (!ok) {
        results.push('SKIP  platform lure: the browser forces https for every stand-in host name (see docs/MANUAL_TEST.md)');
        return;
      }
      // The test page is a fake 'fix' that also says to choose 'Run anyway': since engine 0.1.1 that is a real lure,
      // so it gets the strong warning (plain download steps on such platforms get the calm notice; see test/core.test.ts).
      const view = await tab.waitUi((v) => (v.modalText + v.bannerText).includes('Do not follow the steps on this page'), 'the platform lure warning');
      check('publish-anything platform with a fake fix plus Run anyway: strong warning', (view.modalText + view.bannerText).includes('Anyone can publish a page on this service'), (view.modalText + view.bannerText).slice(0, 160));
    });

    await group('popup and storage', async () => {
      await tab.goto(`chrome-extension://${l.extensionId}/popup.html`);
      let text = '';
      for (let i = 0; i < 60 && !text.includes('Recent warnings'); i++) {
        await sleep(150);
        text = await tab.ev<string>('document.body.innerText');
      }
      check('popup: shows protections and recent warnings', text.includes('Protections') && text.includes('Recent warnings') && text.includes('localhost'), text.slice(0, 300));
      // 0.12.0: unticking a protection asks for a hold and leaves it on until the hold is done.
      const offAsk = await tab.ev<string>(
        `(async () => { const box = document.querySelector('#modules input'); box.click(); await new Promise((r) => setTimeout(r, 300)); const ask = document.querySelector('.off-confirm'); const all = await chrome.storage.local.get(null); const still = box.checked && (all.settings?.modules?.pasteGuard ?? true) !== false; ask?.querySelector('button.plain')?.click(); return JSON.stringify({ ask: !!ask, still, gone: !document.querySelector('.off-confirm') }); })()`,
      );
      check('popup: switching a protection off asks for a hold and changes nothing until then', offAsk === JSON.stringify({ ask: true, still: true, gone: true }), offAsk);
      const stored = await tab.ev<string>('chrome.storage.local.get(null).then((all) => JSON.stringify(all))');
      const parsed = JSON.parse(stored) as { history?: Array<Record<string, unknown>> };
      const keysOk = (parsed.history ?? []).every((e) => Object.keys(e).sort().join(',') === 'a,d,l,m,r,t');
      check('stored history holds only site, protection, level, rule ids, action and time', (parsed.history ?? []).length > 0 && keysOk && !stored.includes('Write-Output') && !stored.includes('ghp_') && !stored.includes('Invoice_2026'), stored.slice(0, 300));
    });

    // 0.13.0: the first-run page (opened by the install) and trust for one protection only.
    await group('first-run page and narrow trust', async () => {
      const pages = ((await cdp.send('Target.getTargets')).targetInfos as Json[]).filter((t) => t.type === 'page' && String(t.url) === `chrome-extension://${l.extensionId}/welcome.html`);
      check('first-run page: opened once by the install', pages.length === 1, `${pages.length} tabs`);
      await tab.goto(`chrome-extension://${l.extensionId}/welcome.html`);
      let text = '';
      for (let i = 0; i < 60 && !text.includes('Pin it'); i++) {
        await sleep(150);
        text = await tab.ev<string>('document.body.innerText');
      }
      const cards = await tab.ev<number>('document.querySelectorAll(".card h2").length');
      check('first-run page: three cards, the pin step and the helper field', cards === 3 && text.includes('Nothing leaves this device') && text.includes('Pin it to your toolbar') && text.includes('Someone to ask'), text.slice(0, 200));
      const saved = await tab.ev<string>(
        `(async () => { document.getElementById('helper').value = 'Sam'; document.getElementById('helper-save').click(); for (let i = 0; i < 40; i++) { const s = await chrome.storage.local.get('settings'); if (s.settings?.helper === 'Sam') break; await new Promise((r) => setTimeout(r, 100)); } const s = await chrome.storage.local.get('settings'); await chrome.runtime.sendMessage({ type: 'set-family', helper: '', strict: false }); return s.settings?.helper ?? ''; })()`,
      );
      check('first-run page: the helper name is saved as the family-safety helper', saved === 'Sam', saved);
      await tab.goto(`chrome-extension://${l.extensionId}/options.html`);
      const narrow = await tab.ev<string>(
        `(async () => { for (let i = 0; i < 60 && !document.getElementById('trust-scope')?.options.length; i++) await new Promise((r) => setTimeout(r, 100)); const scope = document.getElementById('trust-scope'); document.getElementById('trust-input').value = 'narrow-trust.example'; document.getElementById('trust-form').requestSubmit(); for (let i = 0; i < 40; i++) { const s = await chrome.storage.local.get('settings'); if (s.settings?.allowlist?.length) break; await new Promise((r) => setTimeout(r, 100)); } const s = await chrome.storage.local.get('settings'); const entry = s.settings?.allowlist?.find((e) => e.pattern === 'narrow-trust.example'); await new Promise((r) => setTimeout(r, 300)); const listed = document.getElementById('trust-list').innerText; await chrome.runtime.sendMessage({ type: 'remove-trust', pattern: 'narrow-trust.example' }); return JSON.stringify({ options: scope.options.length, chosen: scope.value, modules: entry?.modules ?? null, listed: listed.includes('Look-alike sign-in warning') }); })()`,
      );
      check('trust: the options page adds a site for one protection by default and lists its scope', narrow === JSON.stringify({ options: MODULE_IDS.length + 1, chosen: 'lookalike', modules: ['lookalike'], listed: true }), narrow);
    });

    if (POLICY) {
      await group('browser policy (Windows registry)', async () => {
        const vendor = /msedge/i.test(usedBrowser) ? 'Microsoft\\Edge' : 'Google\\Chrome';
        const root = `HKLM\\Software\\Policies\\${vendor}\\3rdparty\\extensions\\${l.extensionId}`;
        let skipped = false;
        const reg = (...args: string[]): { ok: boolean; text: string } => {
          const r = spawnSync('reg', args, { encoding: 'utf8', windowsHide: true });
          return { ok: r.status === 0, text: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
        };
        const readState = async (): Promise<{ locked: string[]; helper: string; strict: boolean }> => {
          const raw = await tab.ev<string>(`chrome.runtime.sendMessage({ type: 'get-state', url: '' }).then((s) => JSON.stringify({ locked: s.locked, helper: s.settings.helper, strict: s.settings.strict }))`);
          return JSON.parse(raw) as { locked: string[]; helper: string; strict: boolean };
        };
        const waitFor = async (ok: (s: { locked: string[]; helper: string; strict: boolean }) => boolean): Promise<{ locked: string[]; helper: string; strict: boolean }> => {
          let state = await readState();
          for (let i = 0; i < 60 && !ok(state); i++) {
            await sleep(500);
            state = await readState();
          }
          return state;
        };
        try {
          const written = [
            reg('add', `${root}\\policy`, '/v', 'helper', '/t', 'REG_SZ', '/d', 'IT desk, ext. 2000', '/f'),
            reg('add', `${root}\\policy`, '/v', 'strict', '/t', 'REG_DWORD', '/d', '1', '/f'),
            reg('add', `${root}\\policy`, '/v', 'modules', '/t', 'REG_SZ', '/d', '{"codeRelay": true}', '/f'),
          ];
          if (!written.every((w) => w.ok)) {
            if (written.some((w) => /access is denied/i.test(w.text))) {
              results.push('SKIP  browser policy: writing the policy registry needs an administrator terminal (see docs/MANAGED.md)');
              skipped = true;
              return;
            }
            check('browser policy: the registry key could be written', false, written.map((w) => w.text).join(' | '));
            return;
          }
          await tab.goto(`chrome-extension://${l.extensionId}/options.html`);
          const state = await waitFor((s) => s.locked.includes('helper'));
          check('browser policy: settings from the registry are read and locked', state.helper === 'IT desk, ext. 2000' && state.strict && ['helper', 'strict', 'modules.codeRelay'].every((k) => state.locked.includes(k)), JSON.stringify(state));
          await tab.goto(`chrome-extension://${l.extensionId}/options.html`);
          await sleep(800);
          const greyed = await tab.ev<boolean>(`document.getElementById('family-helper').disabled && document.getElementById('family-strict').disabled && !document.getElementById('family-locked').hidden`);
          check('browser policy: the options page shows them greyed out', greyed);
          await tab.goto(`${site}/code-relay.html?kind=link`);
          const wall = await tab.waitUi((v) => v.modalText.includes('Do not type this code into WhatsApp'), 'the code-relay warning under policy');
          check('browser policy: the warning names the helper from the policy and has no "continue anyway"', wall.modalText.includes('Ask IT desk, ext. 2000') && !wall.modalText.includes('Hold to stay'), wall.modalText.slice(0, 300));
        } finally {
          const removed = skipped ? { ok: true, text: '' } : reg('delete', root, '/f');
          if (!removed.ok) results.push(`WARN  could not delete ${root}: ${removed.text}`);
        }
        if (skipped) return;
        await tab.goto(`chrome-extension://${l.extensionId}/options.html`);
        const after = await waitFor((s) => s.locked.length === 0);
        check('browser policy: removing the key gives back the person\'s own settings', after.locked.length === 0 && after.helper === '' && !after.strict, JSON.stringify(after));
      });
    }

    check('no uncaught errors in the extension', cdp.problems.length === 0, cdp.problems.join(' | '));
    results.push(`INFO  the browser restarted the service worker ${Math.max(0, cdp.workerStarts - 1)} time(s) during the run`);
  } catch (e) {
    failed++;
    results.push(`ERROR ${(e as Error).stack ?? (e as Error).message}`);
  } finally {
    clearTimeout(watchdog);
    await stop(l);
  }

  if (PERF) {
    const browser = found[0] as string;
    const runs = 15;
    const without = await launch(browser, false);
    const a = await measure(without, port, runs);
    await stop(without);
    const withExt = await launch(browser, true);
    const b = await measure(withExt, port, runs);
    await stop(withExt);
    const busyRuns = 3;
    const busySeconds = 20;
    const quiet = await launch(browser, false);
    const bw = await measureBusy(quiet, port, busyRuns, busySeconds);
    await stop(quiet);
    const loud = await launch(browser, true);
    const bx = await measureBusy(loud, port, busyRuns, busySeconds);
    await stop(loud);
    const row = (name: string, k: keyof BusyCost, unit: string): string => `        ${name.padEnd(17)} without ${bw[k].toFixed(1)} ${unit}   with ${bx[k].toFixed(1)} ${unit}   added ${(bx[k] - bw[k]).toFixed(1)} ${unit}`;
    results.push(
      `PERF  busy page (changes twice a second, mentions a code and a bank) for ${busySeconds} s, median of ${busyRuns}:`,
      row('main-thread tasks', 'task', 'ms'),
      row('layout', 'layout', 'ms'),
      row('layouts', 'layouts', ''),
      row('scripts', 'script', 'ms'),
      `        extension's own code  ${bx.own.toFixed(1)} ms of CPU (sampled profile; steadier than the page totals above)`,
    );
    results.push(
      `PERF  page with 1,500 paragraphs and 3 iframes, median of ${runs} loads:`,
      `        DOMContentLoaded  without ${a.dcl.toFixed(1)} ms   with ${b.dcl.toFixed(1)} ms   added ${(b.dcl - a.dcl).toFixed(1)} ms`,
      `        load              without ${a.load.toFixed(1)} ms   with ${b.load.toFixed(1)} ms   added ${(b.load - a.load).toFixed(1)} ms`,
    );
  }

  await pages.close();
  console.log(results.join('\n'));
  const count = results.filter((r) => r.startsWith('PASS')).length;
  console.log(failed === 0 ? `\nSmoke test passed (${count} checks).` : `\nSmoke test FAILED (${failed} problems, ${count} checks passed).`);
  process.exit(failed === 0 ? 0 : 1);
}

await main();
