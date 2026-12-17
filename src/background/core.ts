// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * The service worker's logic, kept free of `chrome.*` so it runs under
 * `node --test` with the real engine and a fake storage. service-worker.ts
 * only wires browser events to these functions.
 *
 * Fail-safe rule: every engine call is wrapped; an error or an "incomplete"
 * verdict becomes the level `unknown`, which the decision logic turns into a
 * neutral "could not check" state and never into "safe".
 */

import type { SecretsVerdict, Verdict } from 'safetycatch-engine';
import { addTrust, findTrust, normalizePattern, removeTrust, TRUST_DURATIONS, type TrustEntry } from '../shared/allowlist.ts';
import { codeRelayOf, hasCodeRelayHint } from '../shared/code-relay.ts';
import { asAuthFlow, decideAiPaste, decideAuth, decideCodeRelay, decideDownload, decideHiddenPrompt, decideLogin, decideLure, decidePaste, decideSupportScam } from '../shared/decisions.ts';
import { downloadName, opsForChoice, sanitizePending, type DownloadOp, type PendingDownload } from '../shared/downloads.ts';
import { addEntry, HISTORY_KEY, makeEntry, sanitizeHistory, type HistoryAction, type HistoryEntry } from '../shared/history.ts';
import { localeDir, localeFolder, makeTranslate, parseMessages, pickLocale, type Catalog, type Translate, type UiLocale } from '../shared/i18n.ts';
import { LEVELS, atLeast, rank, type CheckedLevel, type RiskLevel } from '../shared/levels.ts';
import type { WarningModel } from '../shared/model.ts';
import type { ModuleId } from '../shared/modules.ts';
import * as nav from '../shared/navchain.ts';
import { isPlatformHint } from '../shared/platform-hints.ts';
import { isDeviceUrlCandidate, looksRunnable } from '../shared/prefilter.ts';
import { fakeWindowHost } from '../shared/drawn-window.ts';
import { findHiddenPrompt } from '../shared/hidden-prompt.ts';
import { hasPushLure } from '../shared/push-lure.ts';
import { findSignInCodeLink, hasLoopbackRedirect, isLoopbackHost } from '../shared/signin-code.ts';
import type { AckScope, AskPush, AuthReply, ClipboardReply, CodeRelayReply, ContentRequest, HandoutReply, HiddenPromptReply, LoginReply, PageReply, PageRequest, SecretsReply, PushReply, ShowPush, SupportReply, WindowReply, CodePasteReply } from '../shared/protocol.ts';
import { applyManaged, importSettings, keepLocked, parseManaged, sanitizeHelper, sanitizeSettings, SETTINGS_KEY, type ManagedPolicy, type Settings } from '../shared/settings.ts';
import { hostOf, isHttpUrl, originPath } from '../shared/sites.ts';
import { addHandout, recentHandouts, sanitizeHandouts } from '../shared/user-code.ts';
import * as models from './models.ts';

/** The part of the engine the extension uses. */
export interface Engine {
  analyzeCommand(text: string): Verdict;
  analyzePageText(text: string, ctx?: { url?: string | undefined }): Verdict;
  analyzeUrl(url: string, ctx?: { pageTitle?: string | undefined; pageText?: string | undefined; hasPasswordField?: boolean | undefined; referrer?: string | undefined }): Verdict;
  analyzeAuthFlow(url: string, ctx?: { referrer?: string | undefined }): Verdict;
  scanSecrets(text: string, options?: { redactMinSeverity?: RiskLevel | undefined }): SecretsVerdict;
  analyzeDownload(fileName: string, ctx: { url: string; referrer?: string | undefined; pageUrl?: string | undefined }): Verdict;
  localize(verdict: Verdict, locale: string): Verdict;
  levelLabel(level: RiskLevel, locale: string): string;
  translate(key: string, locale: string, params?: Readonly<Record<string, string>>): string | undefined;
  registrableDomain(hostOrUrl: string): string | null;
  ENGINE_VERSION: string;
}

export interface KeyValue {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface CoreDeps {
  engine: Engine;
  /** Persistent storage (settings, recent warnings). */
  local: KeyValue;
  /** Settings fixed by browser policy (`chrome.storage.managed`); absent where the browser has none. */
  managed?: () => Promise<unknown>;
  /** Memory-only storage that survives service-worker sleep but not a browser restart. */
  session: KeyValue;
  now(): number;
  uiLanguage(): string;
  /** Load `_locales/<folder>/messages.json`. */
  loadMessages(folder: string): Promise<unknown>;
  /** Hand a warning to the top frame of a tab. Resolves to true when it was shown. */
  showInTop(tabId: number, push: ShowPush): Promise<boolean>;
  /** Show a warning in the top frame of a tab for a sub-frame; resolves to the button pressed, or null. */
  askInTop(tabId: number, push: AskPush): Promise<string | null>;
  /** Navigate a tab away from the current page. */
  leaveTab(tabId: number): Promise<boolean>;
  /** 0.14.0: mute or unmute a tab. Resolves to whether the tab was muted before. */
  setMuted?(tabId: number, muted: boolean): Promise<boolean>;
  /** Wait a little (used only while a navigation event may still be on its way). */
  sleep(ms: number): Promise<void>;
  /** Run a job soon, after the current event has been handled. */
  defer(job: () => void): void;
  version: string;
}

export interface Sender {
  tabId: number;
  frameId: number;
  /** Address of the tab's top-level page. */
  tabUrl: string;
  /** 0.14.0: address of the frame that asked (the same as `tabUrl` for the top frame). */
  frameUrl?: string;
  /** 0.15.0: the browser reports the tab as playing sound (an extra input for fake support pages, never enough alone). */
  audible?: boolean;
}

export interface DownloadItemLike {
  id: number;
  url: string;
  finalUrl?: string | undefined;
  referrer?: string | undefined;
  filename?: string | undefined;
}

export interface StateReply {
  ok: true;
  version: string;
  engineVersion: string;
  settings: Settings;
  /** Settings fixed by browser policy, which the options page shows but cannot change (`helper`, `strict`, `modules.<id>`). */
  locked: string[];
  history: HistoryEntry[];
  locale: UiLocale;
  dir: 'ltr' | 'rtl';
  /** Every UI string in the chosen language (English where a translation is missing). */
  messages: Catalog;
  /** Translated names of the five risk levels. */
  levels: Record<RiskLevel, string>;
  site: { host: string; canRun: boolean; trust: TrustEntry | null };
}

const ACK_MS = 10 * 60 * 1000;
/** Ordinary prose, long enough for the JavaScript engine to compile the page rules fully on first use. */
const WARM_TEXT = 'This is an ordinary page with a few plain sentences that say nothing of interest at all. '.repeat(30);
/** A character outside Latin-1 (an em dash): strings that contain one are matched by separately compiled code. */
const WIDE_CHARACTER = String.fromCharCode(0x2014);
const NAV_KEY = 'nav';
const ACK_KEY = 'acks';
const HANDOUT_KEY = 'handouts';
const DOWNLOADS_KEY = 'downloads';
/** Browser-owned sites where no extension may run content scripts. */
const RESTRICTED_HOSTS = ['chromewebstore.google.com', 'chrome.google.com', 'microsoftedge.microsoft.com', 'addons.mozilla.org'];

export function createCore(deps: CoreDeps) {
  const { engine } = deps;
  let settingsCache: Settings | null = null;
  let policyCache: ManagedPolicy | null = null;
  const catalogs = new Map<string, Catalog>();
  /**
   * Read-modify-write steps on storage run one after another, so parallel events cannot overwrite
   * each other. Two separate queues: memory-backed session storage (navigation chain, "continue"
   * marks, pending downloads) must never wait behind a slow write to disk (recent warnings).
   */
  const makeQueue = (): { run<T>(job: () => Promise<T>): Promise<T>; idle(): Promise<void> } => {
    let tail: Promise<unknown> = Promise.resolve();
    return {
      run: (job) => {
        const next = tail.then(job, job);
        tail = next.catch(() => undefined);
        return next;
      },
      idle: () => tail.then(() => undefined),
    };
  };
  const disk = makeQueue();
  const memory = makeQueue();

  /**
   * The engine compiles its page rules the first time they are used, which can take a second or more.
   * When a tab opens a page on a publish-anything platform, the question "does this page carry
   * instructions?" is about to be asked, so do that one-off work ahead of it. Once per worker life.
   */
  let warmed = false;
  function warmPageRules(): void {
    if (warmed) return;
    warmed = true;
    safe(() => engine.analyzePageText(WARM_TEXT));
    safe(() => engine.analyzePageText(`${WARM_TEXT} ${WIDE_CHARACTER}`));
  }
  function warmIfPlatform(url: string): void {
    if (warmed) return;
    try {
      const u = new URL(url);
      if (isPlatformHint(u.hostname, u.pathname)) deps.defer(warmPageRules);
    } catch {
      // not a web address
    }
  }

  function safe<T>(fn: () => T): T | null {
    try {
      return fn();
    } catch {
      return null;
    }
  }

  /** `unknown` when the engine threw or reported that it could not finish. */
  function levelOf(v: Verdict | null): CheckedLevel {
    if (!v || v.meta?.['incomplete'] === true) return 'unknown';
    return v.level;
  }

  /** The person's own settings, as stored. Changes start from these, so a policy is never written into them. */
  async function getStored(): Promise<Settings> {
    if (!settingsCache) settingsCache = sanitizeSettings(await deps.local.get(SETTINGS_KEY).catch(() => undefined), deps.now());
    return settingsCache;
  }

  async function getPolicy(): Promise<ManagedPolicy> {
    if (!policyCache) policyCache = parseManaged(deps.managed ? await deps.managed().catch(() => undefined) : undefined);
    return policyCache;
  }

  /** The settings in force: the person's own, with anything a browser policy fixes on top. */
  async function getEffective(): Promise<{ settings: Settings; locked: string[] }> {
    return applyManaged(await getStored(), await getPolicy());
  }

  async function getSettings(): Promise<Settings> {
    return (await getEffective()).settings;
  }

  async function saveSettings(next: Settings): Promise<Settings> {
    settingsCache = next;
    await deps.local.set(SETTINGS_KEY, next);
    return next;
  }

  async function catalog(folder: string): Promise<Catalog> {
    const cached = catalogs.get(folder);
    if (cached) return cached;
    const loaded = parseMessages(await deps.loadMessages(folder).catch(() => null));
    if (Object.keys(loaded).length > 0) catalogs.set(folder, loaded);
    return loaded;
  }

  async function i18n(): Promise<{ t: Translate; locale: UiLocale; dir: 'ltr' | 'rtl'; english: Catalog; local: Catalog }> {
    const locale = pickLocale((await getSettings()).language, deps.uiLanguage());
    const english = await catalog('en');
    const local = locale === 'en' ? english : await catalog(localeFolder(locale));
    const dir = localeDir(locale);
    return { t: makeTranslate(local, english, dir), locale, dir, english, local };
  }

  async function context(): Promise<models.ModelContext & { locale: UiLocale }> {
    const i = await i18n();
    const settings = await getSettings();
    return {
      t: i.t,
      lang: i.locale,
      dir: i.dir,
      locale: i.locale,
      helper: settings.helper,
      strict: settings.strict,
      levelLabel: (level) => safe(() => engine.levelLabel(level, i.locale)) ?? level,
      scopeTitle: (category) => safe(() => engine.translate(`auth.scope.${category}.title`, i.locale)) ?? undefined,
    };
  }

  const localized = (v: Verdict, locale: string): Verdict => safe(() => engine.localize(v, locale)) ?? v;

  /** 0.13.0: trust is per protection; an entry without a module list covers them all. */
  function isTrusted(settings: Settings, module: ModuleId, ...urls: Array<string | undefined>): boolean {
    return urls.some((u) => findTrust(hostOf(u), settings.allowlist, deps.now(), module) !== undefined);
  }

  /** Site name stored in "recent warnings": the registrable domain when there is one. */
  function siteName(url: string): string {
    const host = hostOf(url);
    if (!host) return '';
    return safe(() => engine.registrableDomain(host)) ?? host;
  }

  /**
   * Add an entry to "recent warnings". Callers do not wait for it: a slow disk must never delay a
   * warning. The write is queued, so entries keep their order.
   */
  function record(url: string, module: ModuleId, level: RiskLevel, ruleIds: readonly string[], action: HistoryAction): Promise<void> {
    const entry = makeEntry(siteName(url), module, level, ruleIds, action, deps.now());
    if (!entry) return Promise.resolve();
    return disk.run(async () => {
      const list = sanitizeHistory(await deps.local.get(HISTORY_KEY).catch(() => undefined));
      await deps.local.set(HISTORY_KEY, addEntry(list, entry));
    }).catch(() => undefined);
  }

  // ------------------------------------------------------------------ navigation chain

  async function loadNav(): Promise<nav.NavState> {
    return nav.sanitizeNavState(await deps.session.get(NAV_KEY).catch(() => undefined));
  }

  function updateNav(change: (state: nav.NavState) => nav.NavState): Promise<void> {
    return memory.run(async () => {
      const before = await loadNav();
      const after = nav.prune(change(before), deps.now());
      if (after !== before) await deps.session.set(NAV_KEY, after);
    }).catch(() => undefined);
  }

  /**
   * The navigation chain as seen by a check for the page in `sender`. The content script can ask
   * a moment before the browser's "navigation committed" event for the same page has been
   * processed, so wait briefly until the chain ends at that page.
   */
  async function navFor(sender: Sender): Promise<nav.NavState> {
    const here = originPath(sender.tabUrl);
    let state = await memory.run(loadNav);
    for (let i = 0; i < 5 && here !== null; i++) {
      const entries = state[String(sender.tabId)]?.entries ?? [];
      if (originPath(entries[entries.length - 1]?.url) === here) break;
      await deps.sleep(50);
      state = await memory.run(loadNav);
    }
    return state;
  }

  async function isAcked(key: string): Promise<boolean> {
    const acks = (await deps.session.get(ACK_KEY).catch(() => undefined)) as Record<string, unknown> | undefined;
    const until = acks && typeof acks === 'object' ? acks[key] : undefined;
    return typeof until === 'number' && until > deps.now();
  }

  function setAck(key: string): Promise<void> {
    return memory.run(async () => {
      const raw = await deps.session.get(ACK_KEY).catch(() => undefined);
      const now = deps.now();
      const acks: Record<string, number> = {};
      if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'number' && v > now) acks[k] = v;
      acks[key] = now + ACK_MS;
      await deps.session.set(ACK_KEY, Object.fromEntries(Object.entries(acks).slice(-100)));
    }).catch(() => undefined);
  }

  const ackKey = (sender: Sender, scope: AckScope): string => `${sender.tabId}|${scope}|${(scope === 'auth' ? originPath(sender.tabUrl) : hostOf(sender.tabUrl)) ?? ''}`;

  // ------------------------------------------------------------------ checks asked for by content scripts

  async function checkClipboard(req: Extract<ContentRequest, { type: 'check-clipboard' }>, sender: Sender): Promise<ClipboardReply> {
    const settings = await getSettings();
    if (!settings.modules.pasteGuard || isTrusted(settings, 'pasteGuard', sender.tabUrl)) return { action: 'allow' };
    const command = req.text === '' ? null : safe(() => engine.analyzeCommand(req.text));
    const known = { command: req.text === '' ? ('safe' as const) : levelOf(command), source: req.source, runnable: looksRunnable(req.text), tampered: req.tampered };
    // Reading the page's instructions is by far the slowest step (the engine compiles its page rules the
    // first time, which can take a second or more after the worker wakes). The copy is waiting, so do it
    // only when the page's level could change the outcome. It cannot for the two common cases: ordinary
    // text, and a command that is blocked on its own.
    const pageMatters = req.pageText !== '' && decidePaste({ ...known, page: 'safe' }) !== decidePaste({ ...known, page: 'critical' });
    const page = pageMatters ? safe(() => engine.analyzePageText(req.pageText, { url: sender.tabUrl })) : null;
    const action = decidePaste({ ...known, page: pageMatters ? levelOf(page) : 'safe' });
    if (action === 'allow') return { action };
    const c = await context();
    const info: models.PasteInfo = {
      site: hostOf(sender.tabUrl) ?? '',
      text: req.text,
      source: req.source,
      command: command && levelOf(command) !== 'unknown' ? localized(command, c.locale) : null,
      page: page && levelOf(page) !== 'unknown' ? localized(page, c.locale) : null,
      unchecked: req.text !== '' && levelOf(command) === 'unknown',
    };
    const model = action === 'block' ? models.pasteBlockModel(c, info) : action === 'notice' ? models.pasteNoticeModel(c, info) : models.uncheckedModel(c);
    void record(sender.tabUrl, 'pasteGuard', model.level, model.ruleIds, action === 'block' ? 'blocked' : action === 'notice' ? 'noticed' : 'unchecked');
    const note = c.t('clipboard_note');
    let shownInTop = false;
    if (sender.frameId !== 0) shownInTop = await deps.showInTop(sender.tabId, { type: 'show', model, text: action === 'block' ? req.text : '', note }).catch(() => false);
    return { action, model, note, shownInTop };
  }

  /** Find the brand a page imitates and that brand's real address (the engine's `params.official`, else `meta.brand`). */
  function impersonated(v: Verdict): { brand: string | undefined; official: string | undefined } {
    let brand: string | undefined;
    let official: string | undefined;
    for (const f of v.findings) {
      const p = f.params;
      if (!p) continue;
      if (!brand && p['brand']) brand = p['brand'];
      if (!official && p['official']) official = p['official'];
    }
    const meta = v.meta?.['brand'];
    if (typeof meta === 'object' && meta !== null) {
      const m = meta as { name?: unknown; officialDomains?: unknown };
      if (!brand && typeof m.name === 'string') brand = m.name;
      if (!official && Array.isArray(m.officialDomains) && typeof m.officialDomains[0] === 'string') official = m.officialDomains[0];
    }
    return { brand, official: official && /^[a-z0-9.-]{3,253}$/.test(official) ? official : undefined };
  }

  async function checkLogin(req: Extract<ContentRequest, { type: 'check-login' }>, sender: Sender): Promise<LoginReply> {
    const settings = await getSettings();
    // 0.14.0 (round-2 audit C4): a sign-in form inside a frame is judged by the frame's own address; the page
    // around it is where it was found. Trusting the page around it also quiets its frames.
    const framed = req.frame === true && sender.frameId !== 0 && isHttpUrl(sender.frameUrl);
    const url = framed ? (sender.frameUrl as string) : sender.tabUrl;
    if (!settings.modules.lookalike || !isHttpUrl(url) || isTrusted(settings, 'lookalike', url, framed ? sender.tabUrl : undefined)) return { ui: 'none' };
    const referrer = framed ? (isHttpUrl(sender.tabUrl) ? sender.tabUrl : '') : req.referrer || nav.referrerCandidates(await navFor(sender), sender.tabId, url)[0];
    const verdict = safe(() => engine.analyzeUrl(url, { pageTitle: req.title, pageText: req.pageText, hasPasswordField: true, referrer }));
    let ui = decideLogin(levelOf(verdict), verdict?.findings[0]?.severity ?? 'safe');
    if (ui === 'none' || !verdict) return { ui: 'none' };
    if (ui === 'intercept' && (await isAcked(ackKey(sender, 'login')))) ui = 'banner';
    const c = await context();
    const shown = localized(verdict, c.locale);
    const info: models.LoginInfo = { site: hostOf(url) ?? '', verdict: shown, ...impersonated(shown) };
    const strong = decideLogin(verdict.level, verdict.findings[0]?.severity ?? 'safe') === 'intercept';
    const banner = models.loginBannerModel(c, info, strong);
    void record(url, 'lookalike', banner.level, banner.ruleIds, 'warned');
    return ui === 'intercept' ? { ui, model: models.loginModel(c, info), banner } : { ui, banner };
  }

  async function checkAuth(req: Extract<ContentRequest, { type: 'check-auth' }>, sender: Sender): Promise<AuthReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    if (!settings.modules.authFlow || !isHttpUrl(url) || isTrusted(settings, 'authFlow', url)) return { ui: 'none' };
    const state = await navFor(sender);
    const candidates = [req.referrer, ...nav.referrerCandidates(state, sender.tabId, url)].filter((r, i, all) => isHttpUrl(r) && all.indexOf(r) === i).slice(0, 6);
    // The engine judges one referrer at a time: try each page that led here and keep the most serious result.
    let best = safe(() => engine.analyzeAuthFlow(url));
    let from = '';
    for (const referrer of candidates) {
      const v = safe(() => engine.analyzeAuthFlow(url, { referrer }));
      if (v && (!best || rank(v.level) > rank(best.level) || (v.level === best.level && v.score > best.score))) {
        best = v;
        from = hostOf(referrer) ?? '';
      }
    }
    const flow = asAuthFlow(best?.meta?.['flow']);
    // A web page handed out a code a moment ago and now a device-code page is open. When that page sent the
    // person here, or showed them where to go, treat it as the page they came from, however they came
    // (pop-up, new tab, typed address). A copied code alone (a coupon has the same shape) counts for nothing.
    // The engine decides whether the site is unrelated to the identity provider.
    let handed = false;
    if (flow === 'device-code') {
      const here = hostOf(url);
      const marks = recentHandouts(sanitizeHandouts(await deps.session.get(HANDOUT_KEY).catch(() => undefined), deps.now()), deps.now());
      const led = candidates.map((c) => hostOf(c));
      for (const { host, pointed } of marks.slice(0, 5)) {
        if (host === here || (!pointed && !led.includes(host))) continue;
        const v = safe(() => engine.analyzeAuthFlow(url, { referrer: `https://${host}/` }));
        if (!v || !atLeast(v.level, 'high') || asAuthFlow(v.meta?.['flow']) !== 'device-code') continue;
        if (!best || rank(v.level) >= rank(best.level)) {
          best = v;
          from = host;
          handed = true;
        }
        break;
      }
    }
    let arrival = nav.arrival(state, sender.tabId);
    if (arrival === 'external' && isHttpUrl(req.referrer)) arrival = 'link';
    let decision = decideAuth(levelOf(best), flow, arrival);
    // 0.14.0 (round-2 audit C8, ConsentFix lure side): an app-approval page whose result goes to a program on this
    // computer, reached by a link from a website. A local tool opens such pages itself, in a new tab with no page
    // before it; a website that sends you there wants you to copy the result back to it.
    const site = candidates.map((c) => hostOf(c) ?? '').find((h) => h !== '' && !isLoopbackHost(h));
    if (flow === 'oauth-consent' && site && decision.ui !== 'interstitial' && hasLoopbackRedirect(url)) {
      decision = { ui: 'interstitial', level: 'high', raised: true };
      if (from === '') from = site;
    }
    if (decision.ui === 'none' || !best || flow === 'none' || flow === 'impersonation') return { ui: 'none' };
    let ui = decision.ui;
    if (ui === 'interstitial' && (await isAcked(ackKey(sender, 'auth')))) ui = 'banner';
    const c = await context();
    const provider = typeof best.meta?.['provider'] === 'string' ? best.meta['provider'] : '';
    const model = models.authModel(c, { verdict: localized(best, c.locale), flow, provider, level: decision.level, blocking: ui === 'interstitial', arrival, raised: decision.raised, from, handed });
    void record(url, 'authFlow', decision.level, model.ruleIds, 'warned');
    return { ui, model };
  }

  /**
   * A page put a code-shaped text on the clipboard. Remember the site for 15 minutes (host, time and
   * "pointed at a device-code page", in memory); show a banner there when it does point at one.
   */
  async function codeHandout(req: Extract<ContentRequest, { type: 'code-handout' }>, sender: Sender): Promise<HandoutReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    const host = hostOf(url);
    if (!settings.modules.authFlow || !isHttpUrl(url) || !host || isTrusted(settings, 'authFlow', url)) return { ui: 'none' };
    const pointed = isDeviceUrlCandidate(req.target);
    await memory
      .run(async () => {
        const marks = sanitizeHandouts(await deps.session.get(HANDOUT_KEY).catch(() => undefined), deps.now());
        await deps.session.set(HANDOUT_KEY, addHandout(marks, host, deps.now(), pointed));
      })
      .catch(() => undefined);
    if (sender.frameId !== 0 || !pointed) return { ui: 'none' };
    // The identity provider's own pages (its help pages, its web terminal) may show a code beside their own link:
    // the engine says whether this site is unrelated to the page it points at.
    const v = safe(() => engine.analyzeAuthFlow(req.target, { referrer: url }));
    if (!v || !atLeast(v.level, 'high') || asAuthFlow(v.meta?.['flow']) !== 'device-code') return { ui: 'none' };
    const c = await context();
    const model = models.codeLureModel(c);
    void record(url, 'authFlow', model.level, model.ruleIds, 'warned');
    return { ui: 'banner', model };
  }

  async function checkPage(req: Extract<ContentRequest, { type: 'check-page' }>, sender: Sender): Promise<PageReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    if (!settings.modules.platformLure || !isHttpUrl(url) || isTrusted(settings, 'platformLure', url)) return { ui: 'none' };
    const meta = safe(() => engine.analyzeUrl(url))?.meta;
    const platform = meta && typeof meta['platform'] === 'string' ? meta['platform'] : '';
    if (!platform) return { ui: 'none' };
    const page = safe(() => engine.analyzePageText(req.pageText, { url }));
    const hasInstructions = (page?.findings ?? []).some((f) => f.ruleId !== 'page.ugc-host' && f.ruleId !== 'page.educational');
    // Download-and-run steps are found by the engine itself (page.download-run, since engine 0.1.1).
    const ui = decideLure(true, levelOf(page), hasInstructions);
    if (ui === 'none') return { ui };
    const c = await context();
    const model = models.lureModel(c, platform, page ? localized(page, c.locale) : null, ui === 'warn');
    void record(url, 'platformLure', model.level, model.ruleIds, ui === 'warn' ? 'warned' : 'noticed');
    return { ui, model };
  }

  /**
   * 0.14.0: fake support pages play a looping alarm or a voice. The tab is muted while the full-page warning is shown
   * and unmuted on "continue", on "leave" and when the tab moves on to another site, but only when SafetyCatch muted
   * it (a tab the person muted stays muted). The session value is the site that was muted ('' = none).
   */
  const muteKey = (tabId: number): string => `muted|${tabId}`;
  async function muteTab(on: boolean, sender: Sender): Promise<boolean> {
    if (sender.frameId !== 0 || !deps.setMuted) return false;
    try {
      if (on) {
        if (!(await getSettings()).modules.supportScam) return false;
        const was = await deps.setMuted(sender.tabId, true);
        if (!was) await deps.session.set(muteKey(sender.tabId), siteName(sender.tabUrl) || '?');
        return true;
      }
      return await unmuteTab(sender.tabId);
    } catch {
      return false;
    }
  }
  async function unmuteTab(tabId: number, unlessSite?: string): Promise<boolean> {
    if (!deps.setMuted) return false;
    const site = await deps.session.get(muteKey(tabId)).catch(() => undefined);
    if (typeof site !== 'string' || site === '' || (unlessSite !== undefined && site === unlessSite)) return false;
    await deps.session.set(muteKey(tabId), '');
    await deps.setMuted(tabId, false);
    return true;
  }

  async function checkSupport(req: Extract<ContentRequest, { type: 'check-support' }>, sender: Sender): Promise<SupportReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    if (!settings.modules.supportScam || !isHttpUrl(url) || isTrusted(settings, 'supportScam', url)) return { ui: 'none' };
    const page = safe(() => engine.analyzePageText(req.pageText, { url }));
    if (!page) return { ui: 'none' };
    const isSupportScam = page.findings.some((f) => f.ruleId === 'page.combo.support-scam');
    const has = (id: string): boolean => page.findings.some((f) => f.ruleId === id);
    const scareWithoutNumber = has('page.scare-alert') && (has('page.dont-close') || has('page.fix-error'));
    let ui = decideSupportScam(levelOf(page), isSupportScam, req.trapped, scareWithoutNumber, sender.audible === true);
    if (ui === 'none') return { ui };
    if (ui === 'interstitial' && (await isAcked(ackKey(sender, 'support')))) ui = 'banner';
    const c = await context();
    const model = models.supportModel(c, localized(page, c.locale), ui === 'interstitial', req.trapped && req.keys !== true, req.trapped && req.keys === true);
    void record(url, 'supportScam', model.level, model.ruleIds, 'warned');
    return { ui, model };
  }

  async function checkPush(req: Extract<ContentRequest, { type: 'check-push' }>, sender: Sender): Promise<PushReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    if (!settings.modules.pushLure || sender.frameId !== 0 || !isHttpUrl(url) || isTrusted(settings, 'pushLure', url)) return { ui: 'none' };
    // The content script already looked; the text is checked again here because the page world is not trusted.
    if (!hasPushLure(req.pageText.toLowerCase())) return { ui: 'none' };
    const c = await context();
    const model = models.pushModel(c);
    void record(url, 'pushLure', model.level, model.ruleIds, 'warned');
    return { ui: 'banner', model };
  }

  /**
   * 0.15.0: text hidden on the page that speaks to AI assistants and asks for a harmful action. The content script
   * only sends text it measured as hidden; the text is checked again here because the page world is not trusted.
   */
  async function checkHiddenPrompt(req: Extract<ContentRequest, { type: 'check-hidden-prompt' }>, sender: Sender): Promise<HiddenPromptReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    if (!settings.modules.hiddenPrompt || sender.frameId !== 0 || !isHttpUrl(url) || isTrusted(settings, 'hiddenPrompt', url)) return { ui: 'none' };
    const lower = req.hidden.toLowerCase();
    const hit = findHiddenPrompt(lower);
    if (!hit) return { ui: 'none' };
    // Lower-casing keeps the length for nearly all text; if it did not, the lower-case passage is checked.
    const source = lower.length === req.hidden.length ? req.hidden : lower;
    const command = hit.kind === 'command' ? safe(() => engine.analyzeCommand(source.slice(hit.start, hit.end))) : null;
    let ui = decideHiddenPrompt(command ? levelOf(command) : null);
    if (ui === 'page' && (await isAcked(ackKey(sender, 'prompt')))) ui = 'banner';
    const c = await context();
    const model = models.hiddenPromptModel(c, hit.kind, ui === 'page', command);
    void record(url, 'hiddenPrompt', model.level, model.ruleIds, 'warned');
    return { ui, model };
  }

  async function checkCodeRelay(req: Extract<ContentRequest, { type: 'check-code-relay' }>, sender: Sender): Promise<CodeRelayReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    if (!settings.modules.codeRelay || sender.frameId !== 0 || !isHttpUrl(url) || isTrusted(settings, 'codeRelay', url)) return { ui: 'none' };
    if (!hasCodeRelayHint(req.pageText.toLowerCase())) return { ui: 'none' };
    // The engine leaves out these rules on a company's own sites (WhatsApp Web shows a linking code, banks ask for theirs).
    const page = safe(() => engine.analyzePageText(req.pageText, { url }));
    if (!page) return { ui: 'none' };
    const found = codeRelayOf(page.findings.map((f) => f.ruleId));
    let ui = decideCodeRelay(levelOf(page), found ? (found.combo ? 'combo' : 'clue') : 'none');
    if (ui === 'none' || !found) return { ui: 'none' };
    if (ui === 'page' && (await isAcked(ackKey(sender, 'code')))) ui = 'banner';
    const c = await context();
    const model = models.codeRelayModel(c, localized(page, c.locale), found.kind, ui === 'page');
    void record(url, 'codeRelay', model.level, model.ruleIds, 'warned');
    return { ui, model };
  }

  async function checkWindow(req: Extract<ContentRequest, { type: 'check-window' }>, sender: Sender): Promise<WindowReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    if (!settings.modules.lookalike || sender.frameId !== 0 || !isHttpUrl(url) || isTrusted(settings, 'lookalike', url)) return { ui: 'none' };
    // Checked again here: the shown address must not be this page's site (0.14.0: by the engine's registrable
    // domain, so "accounts.google.co.uk" on a google.co.uk page is quiet too).
    const host = hostOf(url) ?? '';
    const shownText = req.shown.trim().replace(/^[\u{1F512}\u{1F510}\s]+/u, '');
    const shownHost = hostOf(/^https?:\/\//i.test(shownText) ? shownText : `https://${shownText}`) ?? '';
    const site = (h: string): string => safe(() => engine.registrableDomain(h)) ?? h;
    if (shownHost === '' || site(shownHost) === site(host)) return { ui: 'none' };
    const c = await context();
    const listed = fakeWindowHost([req.shown], host) ?? fakeWindowHost([shownHost], host);
    if (listed && req.listed !== false) {
      const model = models.fakeWindowModel(c, listed, host);
      void record(url, 'lookalike', model.level, model.ruleIds, 'warned');
      return { ui: 'modal', model };
    }
    if (req.listed !== false || !shownHost.includes('.')) return { ui: 'none' };
    const model = models.fakeWindowBannerModel(c, shownHost, host);
    void record(url, 'lookalike', model.level, model.ruleIds, 'warned');
    return { ui: 'banner', model };
  }

  async function checkCodePaste(req: Extract<ContentRequest, { type: 'check-code-paste' }>, sender: Sender): Promise<CodePasteReply> {
    const settings = await getSettings();
    const url = sender.tabUrl;
    if (!settings.modules.authFlow || !isHttpUrl(url) || isTrusted(settings, 'authFlow', url)) return { action: 'allow' };
    const host = hostOf(url) ?? '';
    if (findSignInCodeLink(req.text) === null || isLoopbackHost(host)) return { action: 'allow' };
    const c = await context();
    const model = models.codePasteModel(c, host, req.read === true);
    void record(url, 'authFlow', model.level, model.ruleIds, 'warned');
    return { action: 'prompt', model };
  }

  async function checkSecrets(req: Extract<ContentRequest, { type: 'check-secrets' }>, sender: Sender): Promise<SecretsReply> {
    const settings = await getSettings();
    if (!settings.modules.aiPaste || isTrusted(settings, 'aiPaste', sender.tabUrl)) return { action: 'allow' };
    // Hide keys, passwords, card and ID numbers in the redacted copy, but leave low findings such as
    // e-mail addresses readable: the person is pasting into a chat and usually means to share those.
    const verdict = safe(() => engine.scanSecrets(req.text, { redactMinSeverity: 'medium' }));
    const action = decideAiPaste(levelOf(verdict));
    if (action === 'allow') return { action };
    const c = await context();
    if (action === 'unchecked' || !verdict || typeof verdict.redacted !== 'string') return { action: 'unchecked', model: models.aiUncheckedModel(c) };
    const model = models.aiPasteModel(c, localized(verdict, c.locale));
    void record(sender.tabUrl, 'aiPaste', model.level, model.ruleIds, 'warned');
    return { action: 'prompt', redacted: verdict.redacted, model };
  }

  async function handleContent(req: ContentRequest, sender: Sender): Promise<unknown> {
    switch (req.type) {
      case 'check-clipboard':
        return checkClipboard(req, sender);
      case 'check-login':
        return checkLogin(req, sender);
      case 'check-auth':
        return checkAuth(req, sender);
      case 'check-page':
        return checkPage(req, sender);
      case 'check-support':
        return checkSupport(req, sender);
      case 'code-handout':
        return codeHandout(req, sender);
      case 'check-push':
        return checkPush(req, sender);
      case 'check-code-relay':
        return checkCodeRelay(req, sender);
      case 'check-hidden-prompt':
        return checkHiddenPrompt(req, sender);
      case 'check-window':
        return checkWindow(req, sender);
      case 'check-code-paste':
        return checkCodePaste(req, sender);
      case 'check-secrets':
        return checkSecrets(req, sender);
      case 'report':
        void record(sender.tabUrl, req.module, req.level, req.ruleIds, req.action);
        return { ok: true };
      case 'ack':
        await setAck(ackKey(sender, req.scope));
        return { ok: true };
      case 'mute':
        return { ok: await muteTab(req.on, sender) };
      case 'leave': {
        const ok = await deps.leaveTab(sender.tabId).catch(() => false);
        // the scare page is gone: give the tab its sound back for whatever the person opens next
        if (sender.frameId === 0) await unmuteTab(sender.tabId).catch(() => false);
        return { ok };
      }
      case 'ask-top':
        if (sender.frameId === 0) return { id: null };
        return { id: await deps.askInTop(sender.tabId, { type: 'ask', model: req.model }).catch(() => null) };
      case 'show-top':
        if (sender.frameId === 0) return { ok: false };
        return { ok: await deps.showInTop(sender.tabId, { type: 'show', model: req.model, text: '', note: '' }).catch(() => false) };
    }
  }

  // ------------------------------------------------------------------ popup, options and download prompt

  /** Wildcards must not cover a public suffix or a platform where every sub-site belongs to someone else. */
  function isSharedBase(base: string): boolean {
    if ((safe(() => engine.registrableDomain(base)) ?? null) === null) return true;
    const meta = safe(() => engine.analyzeUrl(`https://sub.${base}/`))?.meta;
    return typeof meta?.['platform'] === 'string';
  }

  function cleanAllowlist(settings: Settings): Settings {
    return { ...settings, allowlist: settings.allowlist.filter((e) => normalizePattern(e.pattern, isSharedBase) !== null) };
  }

  async function state(url: string): Promise<StateReply> {
    const { settings, locked } = await getEffective();
    const i = await i18n();
    const host = hostOf(url) ?? '';
    return {
      ok: true,
      version: deps.version,
      engineVersion: engine.ENGINE_VERSION,
      settings,
      locked,
      history: sanitizeHistory(await deps.local.get(HISTORY_KEY).catch(() => undefined)),
      locale: i.locale,
      dir: i.dir,
      messages: { ...i.english, ...i.local },
      levels: Object.fromEntries(LEVELS.map((l) => [l, safe(() => engine.levelLabel(l, i.locale)) ?? l])) as Record<RiskLevel, string>,
      site: { host, canRun: host !== '' && !RESTRICTED_HOSTS.includes(host), trust: findTrust(host, settings.allowlist, deps.now()) ?? null },
    };
  }

  async function handlePage(req: PageRequest): Promise<unknown> {
    switch (req.type) {
      case 'get-state':
        return state(req.url);
      case 'set-settings': {
        // The page sends the settings it showed, which include policy values: keep the stored ones for those.
        const { locked } = await getEffective();
        await saveSettings(cleanAllowlist(keepLocked(sanitizeSettings(req.settings, deps.now()), await getStored(), locked)));
        return { ok: true };
      }
      case 'set-module': {
        // 0.12.0: a protection fixed by browser policy is not written; the popup shows it as locked.
        if ((await getEffective()).locked.includes(`modules.${req.module}`)) return { ok: false, error: 'locked' };
        const s = await getStored();
        await saveSettings({ ...s, modules: { ...s.modules, [req.module]: req.enabled } });
        return { ok: true };
      }
      case 'add-trust': {
        const pattern = normalizePattern(req.pattern, isSharedBase);
        if (pattern === null || !(req.duration in TRUST_DURATIONS)) return { ok: false, error: 'invalid' };
        const s = await getStored();
        await saveSettings({ ...s, allowlist: addTrust(s.allowlist, pattern, deps.now(), TRUST_DURATIONS[req.duration] ?? null, req.scope === 'all' ? null : [req.scope]) });
        return { ok: true };
      }
      case 'remove-trust': {
        const s = await getStored();
        await saveSettings({ ...s, allowlist: removeTrust(s.allowlist, req.pattern.trim().toLowerCase()) });
        return { ok: true };
      }
      case 'set-family': {
        const s = await getStored();
        const { locked } = await getEffective();
        await saveSettings(keepLocked({ ...s, helper: sanitizeHelper(req.helper), strict: req.strict }, s, locked));
        return { ok: true };
      }
      case 'clear-history':
        await disk.run(() => deps.local.set(HISTORY_KEY, []));
        return { ok: true };
      case 'import-settings': {
        const result = importSettings(req.json, deps.now());
        if (!result.ok) return result;
        // 0.16.0: an imported file cannot change what a browser policy fixes, as with set-settings.
        const { locked } = await getEffective();
        await saveSettings(cleanAllowlist(keepLocked(result.settings, await getStored(), locked)));
        return { ok: true };
      }
      case 'download-info':
        return downloadInfo(req.id);
      case 'download-choice':
        return downloadChoice(req.id, req.choice);
    }
  }

  // ------------------------------------------------------------------ downloads

  async function loadPending(): Promise<Record<string, PendingDownload>> {
    return sanitizePending(await deps.session.get(DOWNLOADS_KEY).catch(() => undefined), deps.now());
  }

  function judgeDownload(name: string, item: { url: string; referrer: string; pageUrl: string }): Verdict | null {
    return safe(() => engine.analyzeDownload(name, { url: item.url, referrer: item.referrer || undefined, pageUrl: item.pageUrl || undefined }));
  }

  /**
   * A download started (or its final name became known). Returns true when the
   * person should be asked; the caller then pauses the download and opens the prompt.
   */
  async function downloadSeen(item: DownloadItemLike, pageUrl: string): Promise<boolean> {
    const settings = await getSettings();
    if (!settings.modules.downloads) return false;
    const url = item.finalUrl || item.url || '';
    const referrer = item.referrer ?? '';
    // 0.11.0: trust comes only from the download itself (the page that started it, or the file's own address when
    // there is no referrer). The active tab can be any other site the person trusts, while a background tab
    // starts the download (third audit).
    if (isTrusted(settings, 'downloads', referrer !== '' ? referrer : url)) return false;
    const name = downloadName(item.filename, url);
    if (name === '') return false;
    const verdict = judgeDownload(name, { url, referrer, pageUrl });
    if (decideDownload(levelOf(verdict)) !== 'ask' || !verdict) return false;
    const fresh = await memory.run(async () => {
      const pending = await loadPending();
      if (pending[String(item.id)]) return false; // already asked about this download
      pending[String(item.id)] = { id: item.id, name, url, referrer, pageUrl, finished: false, decided: false, t: deps.now() };
      await deps.session.set(DOWNLOADS_KEY, pending);
      return true;
    });
    if (fresh) void record(pageUrl || referrer || url, 'downloads', verdict.level, verdict.findings.map((f) => f.ruleId), 'warned');
    return fresh;
  }

  /** Remember whether the file had already finished when we tried to pause it. */
  function downloadFinished(id: number, finished: boolean): Promise<void> {
    return memory.run(async () => {
      const pending = await loadPending();
      const p = pending[String(id)];
      if (!p) return;
      p.finished = finished;
      await deps.session.set(DOWNLOADS_KEY, pending);
    });
  }

  async function downloadInfo(id: number): Promise<{ ok: boolean; model?: WarningModel; decided?: boolean; messages?: Record<string, string>; dir?: 'ltr' | 'rtl'; lang?: string }> {
    const p = (await loadPending())[String(id)];
    const c = await context();
    const messages = { gone: c.t('dl_gone'), cancelled: c.t('dl_done_cancelled'), resumed: c.t('dl_done_resumed'), deleted: c.t('dl_done_deleted'), kept: c.t('dl_done_kept'), title: c.t('dl_title') };
    if (!p || p.decided) return { ok: false, decided: p?.decided === true, messages, dir: c.dir, lang: c.lang };
    const verdict = judgeDownload(p.name, p);
    if (!verdict) return { ok: false, messages, dir: c.dir, lang: c.lang };
    const site = hostOf(p.pageUrl) ?? hostOf(p.referrer) ?? hostOf(p.url) ?? '';
    return { ok: true, model: models.downloadModel(c, p.name, site, localized(verdict, c.locale), p.finished), messages, dir: c.dir, lang: c.lang };
  }

  async function downloadChoice(id: number, choice: 'resume' | 'cancel' | 'delete' | 'keep'): Promise<{ ok: boolean; ops: DownloadOp[] }> {
    const done = await memory.run(async () => {
      const pending = await loadPending();
      const p = pending[String(id)];
      if (!p || p.decided) return null;
      const ops = opsForChoice(choice, p.finished);
      if (ops === null) return null;
      p.decided = true;
      await deps.session.set(DOWNLOADS_KEY, pending);
      return { p, ops };
    });
    if (!done) return { ok: false, ops: [] };
    const verdict = judgeDownload(done.p.name, done.p);
    void record(done.p.pageUrl || done.p.referrer || done.p.url, 'downloads', verdict?.level ?? 'high', verdict?.findings.map((f) => f.ruleId) ?? [], choice === 'resume' || choice === 'keep' ? 'proceeded' : 'cancelled');
    return { ok: true, ops: done.ops };
  }

  /**
   * The download prompt was closed without a choice (0.16.0). A paused download gets the prompt's own default,
   * cancel, so it does not stay paused with no way back. A file that had already finished is left as it is:
   * deleting it without a choice would destroy the person's file.
   */
  async function downloadPromptClosed(id: number): Promise<{ ok: boolean; ops: DownloadOp[] }> {
    const p = (await loadPending())[String(id)];
    if (!p || p.decided || p.finished) return { ok: false, ops: [] };
    return downloadChoice(id, 'cancel');
  }

  async function pendingCount(): Promise<number> {
    return Object.values(await loadPending()).filter((p) => !p.decided).length;
  }

  return {
    handleContent,
    handlePage,
    /** Forget cached settings (storage changed elsewhere). */
    invalidate: (): void => {
      settingsCache = null;
      policyCache = null;
    },
    navBefore: (tabId: number, url: string) => updateNav((s) => nav.beforeNavigate(s, tabId, url, deps.now())),
    navCommitted: (tabId: number, url: string, type: string | undefined, qualifiers: readonly string[] | undefined) => {
      warmIfPlatform(url);
      // 0.14.0: a tab muted on a scare page that moves on to another site gets its sound back
      void unmuteTab(tabId, siteName(url)).catch(() => false);
      return updateNav((s) => nav.committed(s, tabId, url, type, qualifiers, deps.now()));
    },
    navCreated: (sourceTabId: number, tabId: number) => updateNav((s) => nav.createdTarget(s, sourceTabId, tabId, deps.now())),
    navRemoved: (tabId: number) => updateNav((s) => nav.tabRemoved(s, tabId)),
    downloadSeen,
    downloadFinished,
    downloadPromptClosed,
    pendingCount,
    /** Resolves when every queued storage write has finished (tests use this). */
    idle: (): Promise<void> => Promise.all([disk.idle(), memory.idle()]).then(() => undefined),
  };
}

export type Core = ReturnType<typeof createCore>;
