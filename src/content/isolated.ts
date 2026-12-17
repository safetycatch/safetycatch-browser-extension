// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Content script (isolated world, document_start). Built twice: content.js for
 * the top frame (with the warning UI and the top-frame-only checks: sign-in
 * pages, device-code and consent pages, trusted-platform lures) and
 * content-frame.js for sub-frames (copy, paste and AI-paste guards only; its
 * warnings are shown by the top frame, see ui-relay.ts). `__TOP_FRAME__` is
 * replaced at build time, so the parts of the other build are left out.
 *
 * It is deliberately thin: it watches for the few risky actions, runs cheap
 * local pre-filters, and asks the service worker (where the detection engine
 * lives) only when something needs a real check. On an ordinary page it sends
 * no messages at all. If the service worker cannot be reached it falls back to
 * a neutral "could not check" state and never reports "safe".
 */

import type { UpMessage } from '../shared/channel.ts';
import { copyCandidates, newCopyContext, type CopyContext } from '../shared/copytrack.ts';
import { decidePaste, type LoginUi, type PasteAction, type PasteSource } from '../shared/decisions.ts';
import { changedElsewhere, createClipLedger, LATE_MS } from '../shared/clip-ledger.ts';
import type { RiskLevel } from '../shared/levels.ts';
import { parseModel, type WarningModel } from '../shared/model.ts';
import type { ModuleId } from '../shared/modules.ts';
import { isPlatformHint } from '../shared/platform-hints.ts';
import { hasInstructionHint, hasScareHint, isAuthUrlCandidate, findDeviceAddress, isDeviceUrlCandidate, looksRunnable, mightHoldSecret, needsCommandCheck } from '../shared/prefilter.ts';
import { looksLikeUserCode } from '../shared/user-code.ts';
import { judgeDrawnWindow } from '../shared/drawn-window.ts';
import { hasCodeRelayHint, isCodeField, type FieldInfo } from '../shared/code-relay.ts';
import { findHiddenPrompt, mayHaveHiddenPrompt } from '../shared/hidden-prompt.ts';
import { hasPushLure } from '../shared/push-lure.ts';
import { findSignInCodeLink, isLoopbackHost } from '../shared/signin-code.ts';
import { LIMITS, type AuthReply, type ClipboardReply, type CodeRelayReply, type ContentRequest, type HandoutReply, type HiddenPromptReply, type LoginReply, type PageReply, type PushReply, type SecretsReply, type SupportReply, type CodePasteReply, type WindowReply } from '../shared/protocol.ts';
import { aiPasteActive, createRateLimiter, familyLines } from '../shared/content-gates.ts';
import { effectiveSettings, SETTINGS_KEY, type Settings } from '../shared/settings.ts';
import { clip, displaySample } from '../shared/text.ts';
import { createIsoChannel } from './channel-iso.ts';
import { collectRoots, deepActive, parentAcross, rootText, shadowOf } from './deep.ts';
import { insertText, saveTarget, type SavedTarget } from './insert.ts';
import { createUi, type ModalHandle } from './ui.ts';
import { createRelayUi } from './ui-relay.ts';

const w = window;
const doc = document;

/** False once the extension was updated, disabled or removed while this page stayed open. */
let alive = true;
/**
 * content-frame.js is also injected into the top frame (a manifest cannot ask for "sub-frames
 * only"), where content.js does the work: that copy stays idle. It must start synchronously in a
 * sub-frame, because a page can create a frame and use its clipboard functions at once.
 */
let idle = false;
if (!__TOP_FRAME__) {
  try {
    idle = w.top === w;
  } catch {
    idle = false; // a cross-origin top frame can throw on access: this is a sub-frame
  }
}

const ui = __TOP_FRAME__
  ? createUi(w, doc)
  : createRelayUi(
      (model) => ask<{ id?: unknown }>({ type: 'ask-top', model }, 10 * 60_000).then((r) => r?.id ?? null),
      (model) => tell({ type: 'show-top', model }),
    );

// ---------------------------------------------------------------- service worker

function stillAlive(): boolean {
  if (!alive) return false;
  try {
    if (chrome.runtime.id) return true;
  } catch {
    // extension context is gone
  }
  alive = false;
  channel?.passive(); // let the page's clipboard calls through untouched
  return false;
}

/**
 * How long to wait for checks that hold nothing up (sign-in page, device-code page, platform notice).
 * A copy or a paste that is waiting for its answer uses the shorter defaults below.
 */
const PASSIVE_TIMEOUT_MS = 8000;
/** Pause before a passive check is repeated after it got no answer. */
const RETRY_AFTER_MS = 1500;
/**
 * A copy that is waiting for its verdict. Must stay below the page-world hook's own limit
 * (about 6 seconds, see main-hooks.ts), after which the hook refuses the write.
 */
const COPY_TIMEOUT_MS = 4500;

/** Ask the service worker. Resolves to null on any failure or timeout ("could not check"). */
function ask<T>(msg: ContentRequest, timeoutMs = 3000): Promise<T | null> {
  if (!stillAlive()) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: T | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      chrome.runtime.sendMessage(msg).then(
        (r) => finish(typeof r === 'object' && r !== null ? (r as T) : null),
        () => {
          stillAlive();
          finish(null);
        },
      );
    } catch {
      stillAlive();
      finish(null);
    }
  });
}

function tell(msg: ContentRequest): void {
  void ask(msg, 1500);
}

function report(module: ModuleId, action: 'restored' | 'proceeded' | 'redacted' | 'cancelled', model: WarningModel): void {
  tell({ type: 'report', module, action, level: model.level, ruleIds: model.ruleIds });
}

/** A string from the browser-language catalog, for the few warnings built without the service worker. */
function local(key: string, params?: Readonly<Record<string, string>>): string {
  let text = '';
  try {
    text = chrome.i18n.getMessage(key);
  } catch {
    return '';
  }
  return params ? text.replace(/\{([a-z]+)\}/g, (whole, name: string) => params[name] ?? whole) : text;
}

function localModel(kind: 'paste-block' | 'unchecked' | 'ai-unchecked', text = ''): WarningModel | null {
  const brand = local('brand');
  if (!brand) return null;
  const base = {
    level: 'medium' as RiskLevel,
    levelLabel: local('level_unknown'),
    lang: local('ui_lang') || 'en',
    dir: local('ui_dir') === 'rtl' ? ('rtl' as const) : ('ltr' as const),
    brand,
    sections: [],
    ruleIds: [],
    ...familyFields(),
  };
  if (kind === 'unchecked') {
    return { ...base, kind, layout: 'banner', module: 'pasteGuard', title: local('unchecked_title'), lead: [local('unchecked_text')], buttons: [{ id: 'ok', label: local('btn_got_it'), style: 'primary' }] };
  }
  if (kind === 'ai-unchecked') {
    return {
      ...base,
      kind,
      layout: 'dialog',
      module: 'aiPaste',
      title: local('ai_unchecked_title'),
      lead: [local('ai_unchecked_text')],
      buttons: [
        { id: 'cancel', label: local('btn_cancel'), style: 'primary' },
        { id: 'paste', label: local('ai_paste'), style: 'secondary' },
      ],
    };
  }
  const sample = displaySample(text);
  return {
    ...base,
    kind,
    layout: 'page',
    module: 'pasteGuard',
    title: local('paste_unchecked_title'),
    lead: [local('paste_unchecked_lead', { site: location.hostname })],
    cleared: local('paste_cleared'),
    notCleared: local('paste_not_cleared'),
    sample: { title: local('paste_sample_title'), text: sample.text, more: sample.hiddenChars > 0 ? local('paste_more_chars', { count: String(sample.hiddenChars) }) : '' },
    buttons: [
      { id: 'keep', label: local('paste_keep'), style: 'primary' },
      { id: 'clear', label: local('paste_clear_now'), style: 'secondary' },
      { id: 'restore', label: local('paste_restore_hold'), style: 'hold' },
    ],
    friction: { hint: local('hold_hint'), typeLabel: local('type_label', { word: local('confirm_word') }), word: local('confirm_word'), covered: local('covered_warning') },
  };
}

let rootsCache: { at: number; roots: ShadowRoot[]; keep: number } | null = null;
/** When an element was last found to have no shadow root. Asking the browser is the costly part of the walk, so "no" is believed for ten seconds. */
const rootless = new WeakMap<Element, number>();
const ROOTLESS_MS = 10_000;

/**
 * The page's shadow roots, open and closed (not our own warning). Collected at most twice a second, and
 * less often on a page where the walk is slow: the walk may use about 1% of the time, so a walk that took
 * 10 ms is repeated no sooner than a second later. An element without a root is not asked about again for ten seconds.
 */
function shadowRoots(): ShadowRoot[] {
  const now = Date.now();
  if (rootsCache && now - rootsCache.at < rootsCache.keep) return rootsCache.roots;
  const started = performance.now();
  let roots: ShadowRoot[] = [];
  try {
    roots = collectRoots<Element, ShadowRoot>(
      doc,
      (el) => {
        const none = rootless.get(el);
        if (none !== undefined && now - none < ROOTLESS_MS) return null;
        const root = shadowOf(el);
        if (!root) rootless.set(el, now);
        return root;
      },
      (el) => ui.isHost(el),
    );
  } catch {
    // only the page's ordinary content is read
  }
  rootsCache = { at: now, roots, keep: Math.min(5000, Math.max(500, Math.round((performance.now() - started) * 100))) };
  return roots;
}

/** All matches in the page and inside its shadow roots. */
function queryDeep<T extends Element>(selector: string, limit: number): T[] {
  const out: T[] = [];
  for (const scope of [doc, ...shadowRoots()]) {
    if (out.length >= limit) break;
    for (const el of scope.querySelectorAll<T>(selector)) {
      if (out.length >= limit) break;
      out.push(el);
    }
  }
  return out;
}

/** The text people can see on the page, including text inside shadow roots (which `innerText` leaves out). */
function pageText(max: number): string {
  try {
    let text = doc.body?.innerText ?? '';
    for (const root of shadowRoots()) {
      if (text.length >= max) break;
      const more = rootText(root, max - text.length);
      if (more !== '') text += `\n${more}`;
    }
    return clip(text, max);
  } catch {
    return '';
  }
}

function leave(): void {
  void ask<{ ok?: boolean }>({ type: 'leave' }, 1500).then((r) => {
    if (r && r.ok === true) return;
    try {
      location.replace('about:blank');
    } catch {
      // nothing else to do
    }
  });
}

// ---------------------------------------------------------------- paste guard (ClickFix / FileFix)

/** Set while we copy our own harmless note with execCommand, so our copy listener fills it in. */
let selfCopy: string | null = null;
/** Texts the person deliberately put back; the page may copy them again without a new warning. */
const approved = new Set<string>();
const recent = new Map<string, { at: number; outcome: Promise<Outcome> }>();
/** At most 30 checks a minute go to the service worker from one frame. */
const takeCheck = createRateLimiter(30, 60_000);
let tampered = false;
let lastBackstop = 0;
let blockOpen: { text: string; handle: ModalHandle } | null = null;
const lastNotice: Record<string, number> = {};

interface Outcome {
  action: PasteAction;
  model: WarningModel | null;
  note: string;
  shownInTop: boolean;
}

// ---- 0.9: the clipboard changed, but not through anything we watch
//
// The hooks in the page's world can be got around by a page that tries (THREAT_MODEL.md, "Hook bypass"). Chrome and
// Edge also tell a focused page THAT the clipboard changed (never what is on it). Every write we know about is
// "announced" here: a hooked call that went through, a copy or cut event, our own harmless note. A change that
// nobody announced was made behind the hooks, and then the page's own instructions decide, as after tampering.

const ledger = createClipLedger();
let lastWindowFocus = 0;
let lastWindowBlur = 0;
/** 0.14.0: when the page last opened a window (reported by the window.open hook). */
let lastPageOpen = 0;
let lastSetData = 0;
let lastSilent = 0;
const copyWrote = new WeakSet<Event>();

/** A clipboard write is happening by a route we watch. */
function announce(): void {
  ledger.announce(Date.now());
}

function onClipboardChange(e: Event): void {
  if (!alive) return;
  const types = (e as Event & { types?: unknown }).types;
  if (Array.isArray(types) && !types.includes('text/plain')) return; // a picture or a file: nothing to paste into a Run box
  const now = Date.now();
  if (ledger.reported(now)) return;
  let focused = true;
  try {
    focused = doc.hasFocus();
  } catch {
    // treat as focused
  }
  // Copied in another window or program and noticed on the way back, or with the browser's own menu ("Copy link address").
  // 0.14.0: not when the trip away was a short one into a window this page had just opened (see changedElsewhere).
  const elsewhere = changedElsewhere({ focused, now, lastFocus: lastWindowFocus, lastBlur: lastWindowBlur, lastMenu, lastPageOpen });
  setTimeout(() => {
    if (ledger.settle() && !elsewhere) silentChange();
  }, LATE_MS);
}

/** Something was copied behind the hooks: if this page tells people to paste and run something, clear it and say so. */
function silentChange(): void {
  const now = Date.now();
  if (now - lastSilent < 3000 || !stillAlive()) return;
  lastSilent = now;
  const look = (again: boolean): void => {
    void evaluate('', 'programmatic', true)
      .then((o) => {
        if (o.action === 'block') return act(o, '');
        // Such pages often show their steps only after the click that copied: look once more.
        if (again) setTimeout(() => look(false), 1500);
        return undefined;
      })
      .catch(() => undefined);
  };
  look(true);
}

async function writeClipboard(text: string): Promise<boolean> {
  announce();
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The frame is not focused, or the browser refused: try the older way.
  }
  selfCopy = text;
  try {
    return doc.execCommand('copy');
  } catch {
    return false;
  } finally {
    selfCopy = null;
  }
}

function presentBlock(model: WarningModel, text: string, note: string, cleared: boolean): void {
  if (blockOpen && blockOpen.handle.isOpen()) {
    if (cleared) blockOpen.handle.setCleared(true);
    return;
  }
  const handle = ui.modal(
    model,
    (id, h) => {
      if (id === 'keep') {
        h.close();
      } else if (id === 'clear') {
        void writeClipboard(note).then((ok) => h.setCleared(ok));
      } else if (id === 'restore' && text !== '') {
        approved.add(text);
        void writeClipboard(text).then((ok) => {
          if (!ok) return;
          report('pasteGuard', 'restored', model);
          h.close();
        });
      }
    },
    cleared,
  );
  blockOpen = { text, handle };
}

function showNotice(model: WarningModel): void {
  const now = Date.now();
  if (now - (lastNotice[model.kind] ?? 0) < 30_000) return;
  lastNotice[model.kind] = now;
  ui.banner(model);
}

/** The engine reads at most 100,000 characters: for longer text send the start and the end. */
function fit(text: string): string {
  return text.length <= LIMITS.text ? text : `${text.slice(0, LIMITS.text - 20_001)}\n${text.slice(-20_000)}`;
}

function underRateLimit(): boolean {
  return takeCheck(Date.now());
}

async function evaluate(text: string, source: PasteSource, evaded = false): Promise<Outcome> {
  let reply: ClipboardReply | null = null;
  const inBudget = underRateLimit();
  if (inBudget) reply = await ask<ClipboardReply>({ type: 'check-clipboard', text: fit(text), pageText: pageText(LIMITS.pageText), source, tampered: tampered || evaded }, COPY_TIMEOUT_MS);
  if (reply && (reply.action === 'allow' || reply.action === 'notice' || reply.action === 'block' || reply.action === 'unchecked')) {
    return { action: reply.action, model: parseModel(reply.model), note: typeof reply.note === 'string' && reply.note ? reply.note : local('clipboard_note'), shownInTop: reply.shownInTop === true };
  }
  // Could not check. Decide locally and never call it safe.
  const budgetSpent = !inBudget && text !== '';
  const action = decidePaste({ command: 'unknown', page: 'unknown', source, runnable: looksRunnable(text), tampered: tampered || evaded, budgetSpent });
  if (budgetSpent && action === 'block') {
    // The page spent the check budget: refuse the write without touching the clipboard, and say once in a while that it was not checked.
    const notice = localModel('unchecked');
    if (notice) showNotice(notice);
    return { action, model: null, note: '', shownInTop: false };
  }
  const model = action === 'block' ? localModel('paste-block', text) : action === 'unchecked' ? localModel('unchecked') : null;
  return { action, model, note: local('clipboard_note'), shownInTop: false };
}

/** Check text that a page put (or wants to put) on the clipboard, and act on the result. */
async function guardWrite(text: string, source: PasteSource): Promise<PasteAction> {
  if (!stillAlive() || approved.has(text)) return 'allow';
  loadSettings(); // family strict mode for warnings built here
  const key = `${source}\n${text}`;
  const now = Date.now();
  for (const [k, old] of recent) if (now - old.at > 5000) recent.delete(k); // copied text is not kept longer than needed
  let entry = recent.get(key);
  if (!entry) {
    entry = { at: now, outcome: evaluate(text, source) };
    recent.set(key, entry);
    if (recent.size > 8) recent.delete(recent.keys().next().value as string);
  }
  const o = await entry.outcome;
  await act(o, text);
  return o.action;
}

/** Carry out a decision: replace the clipboard and show the warning, or show the small notice. */
async function act(o: Outcome, text: string): Promise<void> {
  if (o.action === 'block') {
    const cleared = o.note !== '' && (await writeClipboard(o.note));
    if (o.model && !o.shownInTop) presentBlock(o.model, text, o.note, cleared);
  } else if ((o.action === 'notice' || o.action === 'unchecked') && o.model && !o.shownInTop) {
    showNotice(o.model);
  }
}

/** The page swapped our hooks for pristine browser functions: look at what the page tells people to do. */
function backstop(): void {
  const now = Date.now();
  if (now - lastBackstop < 5000) return;
  lastBackstop = now;
  void guardWrite('', 'programmatic');
}

let copyCtx: CopyContext | null = null;
let exec: { pre: string; setData: string[]; hadEvent: boolean } | null = null;
let lastCopyKey = 0;
let lastMenu = 0;
let lastVerify = 0;

function selectedText(): string {
  let text = '';
  try {
    text = doc.getSelection()?.toString() ?? '';
  } catch {
    // ignore
  }
  if (text === '') {
    const el = deepActive(doc);
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      try {
        const a = el.selectionStart;
        const b = el.selectionEnd;
        if (typeof a === 'number' && typeof b === 'number' && b > a) text = el.value.slice(a, b);
      } catch {
        // input types without a selection
      }
    }
  }
  return text;
}

let lastHandout = 0;

/** The page where a typed code adds a device to an account, when this page links to one or names one ('' when not). */
function devicePageShown(): string {
  try {
    for (const el of queryDeep<HTMLElement>('a[href], form[action]', 400)) {
      const address = el instanceof HTMLAnchorElement ? el.href : el instanceof HTMLFormElement ? el.action : '';
      if (isDeviceUrlCandidate(address)) return address;
    }
  } catch {
    // fall through to the text
  }
  return findDeviceAddress(pageText(LIMITS.pageText));
}

/**
 * A code-shaped text went to the clipboard (a device sign-in code has this shape, and so has a coupon).
 * Tell the service worker that this site handed out a code; it shows a banner when the page also points
 * at a device-code page. The code itself stays here.
 */
function codeHandout(): void {
  const now = Date.now();
  if (!alive || now - lastHandout < 10_000) return;
  lastHandout = now;
  // Shortly after, so that a link the page shows together with the code is already there.
  setTimeout(() => {
    void ask<HandoutReply>({ type: 'code-handout', target: __TOP_FRAME__ ? devicePageShown() : '' }, PASSIVE_TIMEOUT_MS).then((reply) => {
      const model = reply && reply.ui === 'banner' ? parseModel(reply.model) : null;
      if (model) showNotice(model);
    });
  }, 300);
}

function settleCopy(c: CopyContext): void {
  for (const candidate of copyCandidates(c)) {
    if (looksLikeUserCode(candidate.text)) codeHandout();
    if (needsCommandCheck(candidate.text)) void guardWrite(candidate.text, candidate.source).catch(() => undefined);
  }
}

function onCopyCapture(e: Event): void {
  if (selfCopy !== null) {
    // Our own "replace the clipboard with a harmless note" copy. The page never sees it.
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.type === 'copy') (e as ClipboardEvent).clipboardData?.setData('text/plain', selfCopy);
    return;
  }
  if ((e.type !== 'copy' && e.type !== 'cut') || !e.isTrusted || !alive || ui.owns(e)) return;
  const now = Date.now();
  // Announce the write once the event is over: only then is it known whether anything reaches the clipboard
  // (nothing does for an empty selection, or when a handler cancels the copy without giving its own text).
  const had = selectedText() !== '';
  setTimeout(() => {
    if (e.defaultPrevented ? copyWrote.has(e) || lastSetData >= now : had) announce();
  }, 0);
  const byPerson = now - lastCopyKey < 1500 || now - lastMenu < 60_000;
  const programmatic = exec !== null || !byPerson;
  if (exec) exec.hadEvent = true;
  if (!copyCtx) {
    const mine = newCopyContext(programmatic);
    if (exec && exec.pre) mine.selections.push(exec.pre);
    copyCtx = mine;
    setTimeout(() => {
      if (copyCtx === mine) copyCtx = null;
      mine.selections.push(selectedText());
      settleCopy(mine);
    }, 0);
  } else if (programmatic) {
    copyCtx.programmatic = true;
  }
  copyCtx.selections.push(selectedText());
}

function onCopyBubble(e: Event): void {
  if (selfCopy !== null || !copyCtx || !e.isTrusted) return;
  copyCtx.defaultPrevented = e.defaultPrevented;
  if (e.defaultPrevented) {
    try {
      if (((e as ClipboardEvent).clipboardData?.types.length ?? 0) > 0) copyWrote.add(e);
      copyCtx.finalData = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? null;
    } catch {
      // ignore
    }
  } else {
    copyCtx.selections.push(selectedText());
  }
}

function onUp(m: UpMessage): void {
  switch (m.kind) {
    case 'w':
    case 'W':
      if (looksLikeUserCode(m.text)) codeHandout();
      if (!alive || !needsCommandCheck(m.text)) {
        channel?.reply(m.id, true); // answered during the page's own call: nothing is delayed
        return;
      }
      void guardWrite(m.text, 'programmatic').then(
        (action) => channel?.reply(m.id, action !== 'block'),
        // An error of our own is "could not check": refuse what looks like a command, let the rest through.
        () => channel?.reply(m.id, !looksRunnable(m.text)),
      );
      return;
    case 'd':
      announce();
      return;
    case 's':
      lastSetData = Date.now();
      if (copyCtx) copyCtx.setData.push(m.text);
      else if (exec) exec.setData.push(m.text);
      return;
    case 'x':
      exec = { pre: m.text, setData: [], hadEvent: false };
      return;
    case 'X': {
      const e = exec;
      exec = null;
      if (!e || m.id !== 1 || !alive) return;
      if (copyCtx && e.hadEvent) {
        copyCtx.programmatic = true;
        if (m.text) copyCtx.selections.push(m.text);
      } else {
        // The copy happened in a document whose events we do not see (a frame hooked from here).
        const c = newCopyContext(true);
        c.setData = e.setData;
        c.selections = [e.pre, m.text].filter((t) => t !== '');
        if (c.selections.length > 0 || c.setData.length > 0) announce();
        settleCopy(c);
      }
      return;
    }
    case 't':
      tampered = true;
      backstop();
      return;
    case 'n':
      checkPush();
      return;
    case 'r':
      readGate(m);
      return;
    case 'o':
      lastPageOpen = Date.now();
      return;
    case 'k':
      if (__TOP_FRAME__) {
        keyboardLocked = true;
        checkSupport();
      }
      return;
    default:
      return;
  }
}

// ---------------------------------------------------------------- AI-chat paste guard

let settings: Settings | null = null;
let settingsAsked = false;
const ownEvents = new WeakSet<Event>();

function loadSettings(): void {
  if (settingsAsked || !stillAlive()) return;
  settingsAsked = true;
  // The settings in force: the person's own with a browser policy on top, as the service worker uses them.
  const readManaged = (): Promise<unknown> => (chrome.storage.managed ? chrome.storage.managed.get(null).catch(() => undefined) : Promise.resolve(undefined));
  let storedRaw: unknown;
  let managedRaw: unknown;
  try {
    Promise.all([chrome.storage.local.get(SETTINGS_KEY), readManaged()]).then(
      ([stored, managed]) => {
        storedRaw = stored[SETTINGS_KEY];
        managedRaw = managed;
        settings = effectiveSettings(storedRaw, managedRaw, Date.now());
        chrome.storage.onChanged.addListener((changes, area) => {
          const change = changes[SETTINGS_KEY];
          if (area === 'local' && change) {
            storedRaw = change.newValue;
            settings = effectiveSettings(storedRaw, managedRaw, Date.now());
          } else if (area === 'managed') {
            void readManaged().then((m) => {
              managedRaw = m;
              settings = effectiveSettings(storedRaw, managedRaw, Date.now());
            });
          }
        });
      },
      () => {
        settingsAsked = false;
      },
    );
  } catch {
    settingsAsked = false;
  }
}

/** Family safety for the warnings built here when the service worker does not answer (0.16.0: strict mode holds there too). */
function familyFields(): Pick<WarningModel, 'ask' | 'strict'> {
  return familyLines(settings, local);
}

function topHost(): string {
  if (__TOP_FRAME__) return location.hostname;
  try {
    const origins = location.ancestorOrigins;
    const top = origins && origins.length > 0 ? origins[origins.length - 1] : undefined;
    if (top) return new URL(top).hostname;
  } catch {
    // not available in every browser
  }
  return location.hostname;
}

function aiActive(): boolean {
  return aiPasteActive(settings, location.hostname, location.pathname, topHost(), Date.now());
}

// ---------------------------------------------------------------- sign-in address with a code ("ConsentFix"), every frame

function localCodeModel(): WarningModel | null {
  const brand = local('brand');
  const title = local('codepaste_title');
  if (!brand || !title) return null;
  return {
    kind: 'code-paste',
    layout: 'dialog',
    module: 'authFlow',
    level: 'high',
    levelLabel: local('level_unknown'),
    lang: local('ui_lang') || 'en',
    dir: local('ui_dir') === 'rtl' ? 'rtl' : 'ltr',
    brand,
    title,
    lead: [local('codepaste_lead', { site: topHost() }), local('codepaste_never')],
    sections: [],
    ...familyFields(),
    buttons: [
      { id: 'cancel', label: local('codepaste_cancel'), style: 'primary' },
      { id: 'anyway', label: local('codepaste_anyway'), style: 'hold' },
    ],
    friction: { hint: local('hold_hint'), typeLabel: local('type_label', { word: local('confirm_word') }), word: local('confirm_word'), covered: local('covered_warning') },
    ruleIds: ['auth.code-paste'],
  };
}

/**
 * Pasting or dropping the address of a finished sign-in (with its one-time code) into a website:
 * hold it back and ask first. Only a program on this computer (a localhost page) should get it.
 * The service worker decides (module switch, trusted sites) and words the warning.
 */
function codePasteBlocks(e: Event, text: string, saved: SavedTarget | null): boolean {
  if (findSignInCodeLink(text) === null || isLoopbackHost(topHost()) || isLoopbackHost(location.hostname)) return false;
  e.preventDefault();
  e.stopImmediatePropagation();
  const target = saved ?? saveTarget(doc);
  const put = (): void => {
    insertText(doc, target, text, (ev) => ownEvents.add(ev));
  };
  void ask<CodePasteReply>({ type: 'check-code-paste', text }, 3000).then((reply) => {
    if (reply && reply.action === 'allow') return put();
    const model = (reply ? parseModel(reply.model) : null) ?? localCodeModel();
    // The extension can no longer explain anything (it was updated or removed): do not swallow the paste.
    if (!model) return put();
    ui.modal(model, (id, h) => {
      h.close();
      if (id === 'anyway') {
        put();
        report('authFlow', 'proceeded', model);
      } else {
        report('authFlow', 'cancelled', model);
      }
    });
  });
  return true;
}

/**
 * 0.8: the page reads the clipboard itself and it holds a finished sign-in address (ConsentFix without a paste).
 * Ordinary text is let through at once; the service worker words the warning and the page gets nothing on "no".
 */
function readGate(m: UpMessage): void {
  if (!alive || findSignInCodeLink(m.text) === null || isLoopbackHost(topHost()) || isLoopbackHost(location.hostname)) {
    channel?.reply(m.id, true);
    return;
  }
  void ask<CodePasteReply>({ type: 'check-code-paste', text: m.text, read: true }, 3000).then((reply) => {
    if (reply && reply.action === 'allow') return channel?.reply(m.id, true);
    const model = (reply ? parseModel(reply.model) : null) ?? localCodeModel();
    // Without a model nothing can be explained: refuse quietly (the page gets an empty clipboard).
    if (!model) return channel?.reply(m.id, false);
    ui.modal(model, (id, h) => {
      h.close();
      const ok = id === 'anyway';
      channel?.reply(m.id, ok);
      report('authFlow', ok ? 'proceeded' : 'cancelled', model);
    });
  });
}

function onDrop(e: Event): void {
  if (ownEvents.has(e) || !e.isTrusted || ui.owns(e) || !stillAlive()) return;
  let text = '';
  try {
    const data = (e as DragEvent).dataTransfer;
    const uri = (data?.getData('text/uri-list') ?? '').split(/\r?\n/).find((line) => line !== '' && !line.startsWith('#')) ?? '';
    text = uri || (data?.getData('text/plain') ?? '');
  } catch {
    return;
  }
  if (findSignInCodeLink(text) === null) return;
  // A "Paste anyway" puts the address where it was dropped.
  const field = eventField(e);
  if (field instanceof HTMLElement) {
    try {
      field.focus({ preventScroll: true });
    } catch {
      // not focusable
    }
  }
  codePasteBlocks(e, text, null);
}

function onPaste(e: Event): void {
  if (ownEvents.has(e) || !e.isTrusted || ui.owns(e) || !stillAlive()) return;
  if (loginBlocks(e)) return;
  let pasted = '';
  try {
    pasted = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
  } catch {
    pasted = '';
  }
  if (codePasteBlocks(e, pasted, null)) return;
  if (!aiActive()) return;
  let text = '';
  try {
    text = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
  } catch {
    return;
  }
  if (!mightHoldSecret(text)) return;
  // The engine runs in the service worker, so the paste has to be held back first and replayed after the answer.
  e.preventDefault();
  e.stopImmediatePropagation();
  const saved = saveTarget(doc);
  const put = (value: string): void => {
    insertText(doc, saved, value, (ev) => ownEvents.add(ev));
  };
  const refocus = (): void => {
    if (saved.element instanceof HTMLElement) saved.element.focus({ preventScroll: true });
  };
  const request: Promise<SecretsReply | null> = text.length > LIMITS.text ? Promise.resolve(null) : ask<SecretsReply>({ type: 'check-secrets', text }, 4000);
  void request.then((reply) => {
    if (reply && reply.action === 'allow') return put(text);
    const model = reply ? parseModel(reply.model) : null;
    if (reply && reply.action === 'prompt' && model && typeof reply.redacted === 'string') {
      const redacted = reply.redacted;
      ui.modal(model, (id, h) => {
        h.close();
        if (id === 'redact') {
          put(redacted);
          report('aiPaste', 'redacted', model);
        } else if (id === 'anyway') {
          put(text);
          report('aiPaste', 'proceeded', model);
        } else {
          refocus();
          report('aiPaste', 'cancelled', model);
        }
      });
      return;
    }
    // Could not check: say so, and let the person decide.
    const fallback = (reply && reply.action === 'unchecked' ? model : null) ?? localModel('ai-unchecked');
    if (!fallback) return put(text);
    ui.modal(fallback, (id, h) => {
      h.close();
      if (id === 'paste') put(text);
      else refocus();
    });
  });
}

// ---------------------------------------------------------------- look-alike sign-in page (top frame)

const login: { state: 'idle' | 'checking' | 'done'; ui: LoginUi; model: WarningModel | null; acked: boolean; href: string; checks: number; asking: boolean } = {
  asking: false,
  state: 'idle',
  ui: 'none',
  model: null,
  acked: false,
  href: '',
  checks: 0,
};

const isPassword = (node: unknown): node is HTMLInputElement => node instanceof HTMLInputElement && node.type === 'password';

function eventField(e: Event): unknown {
  let first: unknown = e.target;
  try {
    first = e.composedPath()[0];
  } catch {
    // keep the target
  }
  // An event from inside a closed shadow root arrives with the element that holds the root as its target.
  // For typing and focus the box in question is the focused one.
  try {
    if (first instanceof Element && shadowOf(first)) return deepActive(doc) ?? first;
  } catch {
    // keep what the event says
  }
  return first;
}

function showLoginModal(): void {
  const model = login.model;
  // In a sub-frame the warning is drawn by the top frame: ask once and hold typing until it answers.
  if (!model || ui.modalOpen() || login.asking) return;
  const field = deepActive(doc);
  if (!__TOP_FRAME__) login.asking = true;
  ui.modal(model, (id, h) => {
    login.asking = false;
    if (id === 'leave') {
      leave();
    } else if (id === 'stay') {
      login.acked = true;
      h.close();
      tell({ type: 'ack', scope: 'login' });
      report('lookalike', 'proceeded', model);
      if (field instanceof HTMLElement) field.focus({ preventScroll: true });
    }
  });
}

function checkLogin(): void {
  if (!stillAlive() || login.state === 'checking' || login.checks >= 5) return;
  if (login.state === 'done' && login.href === location.href) return;
  login.state = 'checking';
  login.href = location.href;
  login.checks++;
  // 0.14.0: a sub-frame asks about its own address (frame: true); the top frame shows the warning.
  const request: ContentRequest = { type: 'check-login', title: doc.title, pageText: pageText(LIMITS.loginText), referrer: doc.referrer };
  if (!__TOP_FRAME__) request.frame = true;
  void ask<LoginReply>(request, PASSIVE_TIMEOUT_MS).then((reply) => {
    login.ui = 'none';
    login.model = null;
    if (!reply) {
      // No answer (the service worker was restarting, or the machine is very slow): this is "not checked",
      // not "fine". Ask again shortly; the number of checks per page is capped.
      login.state = 'idle';
      setTimeout(scanForPassword, RETRY_AFTER_MS);
      return;
    }
    login.state = 'done';
    const banner = parseModel(reply.banner);
    if (reply.ui !== 'none' && banner) ui.banner(banner);
    if (reply.ui === 'intercept') {
      login.model = parseModel(reply.model);
      if (login.model) {
        login.ui = 'intercept';
        if ((isPassword(deepActive(doc)) || filled) && !login.acked) {
          unfill(filled);
          showLoginModal();
        }
      }
    } else {
      login.ui = reply.ui === 'banner' ? 'banner' : 'none';
    }
    filled = null;
  });
}

/** Stop typing into a password field on a page judged to be a look-alike, and show why. */
function loginBlocks(e: Event): boolean {
  if (!alive || !isPassword(eventField(e))) return false;
  if (login.state === 'idle' || (login.state === 'done' && login.href !== location.href)) checkLogin();
  if (login.ui !== 'intercept' || login.acked || !login.model) return false;
  if (e.type !== 'focusin') {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  showLoginModal();
  return true;
}

/** 0.15.0 (C4): a password box that was filled while the sign-in check was still running. */
let filled: HTMLInputElement | null = null;

/** Take a filled-in password back out of a box on a page judged to be a look-alike (best effort: the page may have read it already). */
function unfill(field: HTMLInputElement | null): void {
  try {
    if (field && field.value !== '') field.value = '';
  } catch {
    // ignore
  }
}

/**
 * 0.15.0 (C4): a password manager fills the sign-in form without putting the cursor in it, so no focus or typing
 * event comes. Its `input` and `change` events are watched instead (they may be made by a script, such as the password
 * manager's own, so untrusted ones count too: a page that fakes them only gets itself checked).
 */
function onFill(e: Event): void {
  const field = eventField(e);
  if (!alive || !isPassword(field) || ui.owns(e)) return;
  if (login.state === 'idle' || (login.state === 'done' && login.href !== location.href)) {
    filled = field;
    checkLogin();
    return;
  }
  if (login.state === 'checking') {
    filled = field;
    return;
  }
  if (login.ui !== 'intercept' || login.acked || !login.model) return;
  unfill(field);
  showLoginModal();
}

let scanTimer: ReturnType<typeof setTimeout> | undefined;
function scanForPassword(): void {
  scanTimer = undefined;
  try {
    if (doc.querySelector('input[type="password" i]') || queryDeep('input[type="password" i]', 1).length > 0) checkLogin();
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------- fake sign-in pop-up drawn in the page (top frame)

let windowShown = false;
let windowScans = 0;
let windowTimer: ReturnType<typeof setTimeout> | undefined;

const PADLOCK_SELECTOR = '[aria-label*="lock" i], [title*="lock" i], img[alt*="lock" i], [aria-label*="secure" i], [class*="padlock" i]';
const PADLOCK_RE = /[\u{1F512}\u{1F510}]|\b(?:padlock|lock|secure)\b/iu;

/**
 * Short texts in a layer (0.14.0: structure first): leaf elements and read-only fields (a fake address bar can be
 * either), the joined text of small rows (an address split over several spans), and `alt`, `aria-label` and
 * `title` values (an address drawn as a picture). Also whether the bar shows a padlock.
 */
function layerTexts(layer: Element, below: DOMRect): { texts: string[]; padlock: boolean } {
  const out: string[] = [];
  let padlock = false;
  const walker = doc.createTreeWalker(layer, NodeFilter.SHOW_ELEMENT);
  let count = 0;
  for (let node = walker.nextNode(); node && count < 600; node = walker.nextNode(), count++) {
    const el = node as Element;
    // The address bar sits just above the sign-in frame or form, across the same columns.
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.bottom > below.top + 8 || r.bottom < below.top - 420 || r.right < below.left || r.left > below.right) continue;
    for (const name of ['alt', 'aria-label', 'title']) {
      const v = el.getAttribute(name);
      if (v && v.length <= 300) {
        out.push(v);
        if (PADLOCK_RE.test(v)) padlock = true;
      }
    }
    const isField = el instanceof HTMLInputElement && el.type !== 'password' && (el.readOnly || el.disabled);
    if (isField) {
      out.push(el.value.slice(0, 300));
      continue;
    }
    const text = el.textContent ?? '';
    if (/[\u{1F512}\u{1F510}]/u.test(text) && text.length <= 300) padlock = true;
    if (el.localName === 'svg' && el.childElementCount > 0 && text.trim() === '') padlock = padlock || r.width < 40;
    if (text.length > 300) continue;
    if (el.childElementCount === 0) out.push(text);
    else if (el.childElementCount <= 12) out.push(text.replace(/\s+/g, ' '));
  }
  // A padlock picture often has no size of its own in the layout (an inline SVG): look for one by name anywhere in the box.
  if (!padlock) padlock = layer.querySelector(PADLOCK_SELECTOR) !== null || /[\u{1F512}\u{1F510}]/u.test((layer.textContent ?? '').slice(0, 2000));
  return { texts: out, padlock };
}

function frameHostOf(target: Element): string {
  if (!(target instanceof HTMLIFrameElement)) return '';
  try {
    const u = new URL(target.src, location.href);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname : '';
  } catch {
    return '';
  }
}

/** The sign-in site a box drawn over the page pretends to be, or null. */
function findFakeWindow(): { host: string; listed: boolean } | null {
  const targets = queryDeep('iframe, input[type="password" i]', 20);
  for (let i = 0; i < targets.length && i < 20; i++) {
    const target = targets[i];
    if (!target) continue;
    const rect = target.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 20) continue;
    // The nearest ancestor drawn on its own layer (fixed or absolute): the fake window or its backdrop.
    let layer: Element | null = parentAcross(target);
    for (let depth = 0; layer && depth < 15; depth++, layer = parentAcross(layer)) {
      const position = w.getComputedStyle(layer).position;
      if (position === 'fixed' || position === 'absolute') break;
    }
    if (!layer) continue;
    const found = judgeDrawnWindow({ ...layerTexts(layer, rect), frameHost: frameHostOf(target) }, location.hostname);
    if (found) return found;
  }
  return null;
}

function scanForWindow(): void {
  windowTimer = undefined;
  if (!__TOP_FRAME__ || windowShown || windowScans >= 40 || !stillAlive()) return;
  windowScans++;
  let found: { host: string; listed: boolean } | null = null;
  try {
    found = findFakeWindow();
  } catch {
    return;
  }
  if (!found) return;
  windowShown = true;
  void ask<WindowReply>({ type: 'check-window', shown: found.host, listed: found.listed }, PASSIVE_TIMEOUT_MS).then((reply) => {
    const model = reply ? parseModel(reply.model) : null;
    if (reply?.ui === 'banner' && model) {
      ui.banner(model);
      return;
    }
    if (!reply || reply.ui !== 'modal' || !model) return;
    ui.modal(model, (id, h) => {
      if (id === 'leave') {
        leave();
      } else if (id === 'stay') {
        h.close();
        report('lookalike', 'proceeded', model);
      }
    });
  });
}

/** Look again a little later: fake windows usually appear when a "Sign in with ..." button is pressed. */
function scheduleWindowScan(delay = 600): void {
  if (!__TOP_FRAME__ || windowShown || windowScans >= 40 || windowTimer !== undefined) return;
  windowTimer = setTimeout(scanForWindow, delay);
}

// ---------------------------------------------------------------- device-code / app-approval pages, platform lures (top frame)

let authHref = '';
let authTries = 0;
function checkAuth(): void {
  if (!__TOP_FRAME__ || authHref === location.href || !isAuthUrlCandidate(location.href)) return;
  authHref = location.href;
  void ask<AuthReply>({ type: 'check-auth', referrer: doc.referrer }, PASSIVE_TIMEOUT_MS).then((reply) => {
    if (!reply && ++authTries < 3) {
      // Not checked yet: try again shortly rather than leave a sign-in page without its warning.
      authHref = '';
      setTimeout(checkAuth, RETRY_AFTER_MS);
      return;
    }
    const model = reply ? parseModel(reply.model) : null;
    if (!reply || !model) return;
    if (reply.ui === 'banner') {
      ui.banner(model);
    } else if (reply.ui === 'interstitial') {
      ui.modal(model, (id, h) => {
        if (id === 'leave') {
          leave();
        } else if (id === 'continue') {
          h.close();
          tell({ type: 'ack', scope: 'auth' });
          report('authFlow', 'proceeded', model);
        }
      });
    }
  });
}

let lureTries = 0;
let lureDone = false;
function checkLure(): void {
  if (!__TOP_FRAME__ || lureDone || lureTries >= 3 || !stillAlive() || !isPlatformHint(location.hostname, location.pathname)) return;
  lureTries++;
  const text = pageText(LIMITS.pageText);
  if (!hasInstructionHint(text)) return;
  void ask<PageReply>({ type: 'check-page', pageText: text }, PASSIVE_TIMEOUT_MS).then((reply) => {
    const model = reply ? parseModel(reply.model) : null;
    if (!reply || !model || reply.ui === 'none' || lureDone) return;
    lureDone = true;
    ui.banner(model);
  });
}

// ---------------------------------------------------------------- fake "click Allow" prompts (top frame)

let pushShown = false;
let pushTries = 0;

/** The page asked for notification permission. Warn when its text calls the Allow button proof of something. */
function checkPush(): void {
  if (!__TOP_FRAME__ || pushShown || pushTries >= 3 || !stillAlive()) return;
  const text = pageText(LIMITS.pageText);
  if (!hasPushLure(text.toLowerCase())) return;
  pushTries++;
  void ask<PushReply>({ type: 'check-push', pageText: text }, PASSIVE_TIMEOUT_MS).then((reply) => {
    const model = reply ? parseModel(reply.model) : null;
    if (!reply || !model || reply.ui !== 'banner' || pushShown) return;
    pushShown = true;
    ui.banner(model);
  });
}

// ---------------------------------------------------------------- hidden instructions for AI assistants (top frame)

let promptTries = 0;
let promptShown: 'none' | 'banner' | 'page' = 'none';

const NOT_DRAWN_TAGS = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'select', 'option', 'title', 'svg']);

/** Red, green, blue and alpha of a computed colour ("rgb(1, 2, 3)" or "rgba(1, 2, 3, 0.5)"); null for anything else. */
function rgba(value: string): [number, number, number, number] | null {
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(value);
  if (!m) return null;
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), a];
}

function luminance([r, g, b]: [number, number, number, number]): number {
  const f = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** The colour drawn behind an element: the first solid background up the tree (white when none; null under a picture). */
function backdrop(el: Element): [number, number, number, number] | null {
  for (let node: Element | null = el, depth = 0; node && depth < 25; node = node.parentElement, depth++) {
    const cs = getComputedStyle(node);
    if (cs.backgroundImage !== 'none') return null;
    const c = rgba(cs.backgroundColor);
    if (c && c[3] >= 0.5) return c;
  }
  return [255, 255, 255, 1];
}

/**
 * 0.15.0: is this element's text drawn where people cannot read it? `display: none`, `visibility: hidden`, see-through,
 * a font under 3 px, a box of 1 px or less, clipped away by a parent of no size, pushed off the page, indented away,
 * or written in (almost) the background colour. Text in a closed `<details>` is not hidden: people can open it.
 */
function notDrawn(el: Element): boolean {
  if (el.closest('details:not([open])')) return false;
  const he = el as HTMLElement & { checkVisibility?: (o: Record<string, boolean>) => boolean };
  if (typeof he.checkVisibility === 'function' && !he.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return true;
  const cs = getComputedStyle(el);
  if (Number.parseFloat(cs.fontSize) < 3 || Number.parseFloat(cs.textIndent) < -999) return true;
  const r = el.getBoundingClientRect();
  if (r.width <= 1 || r.height <= 1) return true;
  const right = Math.max(doc.documentElement.scrollWidth, w.innerWidth);
  if (r.right + w.scrollX <= 0 || r.bottom + w.scrollY <= 0 || r.left + w.scrollX >= right) return true;
  if (/inset\(\s*(?:50|100)%/.test(cs.clipPath) || /rect\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)/.test(cs.clip)) return true;
  for (let p = el.parentElement, depth = 0; p && depth < 6; p = p.parentElement, depth++) {
    const ps = getComputedStyle(p);
    if (ps.overflow === 'visible') continue;
    const pr = p.getBoundingClientRect();
    if (pr.width <= 1 || pr.height <= 1) return true;
  }
  const fg = rgba(cs.color);
  if (!fg) return false;
  if (fg[3] < 0.1) return true;
  const bg = backdrop(el);
  if (!bg) return false;
  const [a, b] = [luminance(fg), luminance(bg)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 1.25;
}

/**
 * Text on the page that people cannot see, plus HTML comments: only looked for when the whole text (seen or not)
 * speaks to an AI at all, which few pages do (4 of 4,394 honest pages in the engine's web-page set). Blocks are
 * separated by a blank line; at most 2,000 text pieces and 20,000 characters.
 */
function hiddenText(): string {
  const root = doc.documentElement;
  if (!root) return '';
  let comments = '';
  const cw = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  for (let node = cw.nextNode(), n = 0; node && n < 300 && comments.length < LIMITS.pageText; node = cw.nextNode(), n++) comments += `\n\n${node.nodeValue ?? ''}`;
  const all = `${(doc.body?.textContent ?? '').slice(0, 400_000)}${comments}`.toLowerCase();
  if (!mayHaveHiddenPrompt(all)) return '';
  const out: string[] = comments === '' ? [] : [comments.trim()];
  let size = comments.length;
  const verdicts = new Map<Element, boolean>();
  let last: Element | null = null;
  const tw = doc.createTreeWalker(doc.body ?? root, NodeFilter.SHOW_TEXT);
  for (let node = tw.nextNode(), n = 0; node && n < 2000 && size < LIMITS.pageText; node = tw.nextNode()) {
    const text = node.nodeValue ?? '';
    const el = node.parentElement;
    if (!el || text.trim() === '' || NOT_DRAWN_TAGS.has(el.localName) || ui.isHost(el)) continue;
    n++;
    let hidden = verdicts.get(el);
    if (hidden === undefined) {
      hidden = notDrawn(el);
      verdicts.set(el, hidden);
    }
    if (!hidden) {
      last = null;
      continue;
    }
    // Pieces of one hidden block stay together; a new hidden place starts a new block.
    if (last && (el === last || el.parentElement === last.parentElement || last.contains(el) || el.contains(last))) out[out.length - 1] += ` ${text}`;
    else out.push(text);
    last = el;
    size += text.length + 2;
  }
  return clip(out.join('\n\n'), LIMITS.pageText);
}

/** Does text hidden on the page tell AI assistants to run a command, pay, send the person's data or delete things? */
function checkHiddenPrompt(): void {
  if (!__TOP_FRAME__ || promptShown !== 'none' || promptTries >= 2 || !stillAlive()) return;
  promptTries++;
  let hidden = '';
  try {
    hidden = hiddenText();
  } catch {
    return;
  }
  if (hidden === '' || !findHiddenPrompt(hidden.toLowerCase())) return;
  void ask<HiddenPromptReply>({ type: 'check-hidden-prompt', hidden }, PASSIVE_TIMEOUT_MS).then((reply) => {
    const model = reply ? parseModel(reply.model) : null;
    if (!reply || !model || reply.ui === 'none' || promptShown !== 'none') return;
    promptShown = reply.ui;
    if (reply.ui === 'banner') {
      ui.banner(model);
      return;
    }
    ui.modal(model, (id, h) => {
      if (id === 'leave') {
        leave();
      } else if (id === 'continue') {
        h.close();
        tell({ type: 'ack', scope: 'prompt' });
        report('hiddenPrompt', 'proceeded', model);
      }
    });
  });
}

// ---------------------------------------------------------------- fake support alerts (top frame)

let supportTries = 0;
/** 0.15.0: the page's text had scare words, so a click (which lets a page start its alarm sound) asks again: the service worker now also knows whether the tab plays sound. */
let scareSeen = false;
let lastScareClick = 0;
/** Set for the check made after such a click: a page that already shows the banner is asked about again. */
let soundRecheck = false;

function scareClick(): void {
  if (!__TOP_FRAME__ || !scareSeen || supportShown === 'interstitial') return;
  const now = Date.now();
  if (now - lastScareClick < 4000) return;
  lastScareClick = now;
  // The browser marks the tab as playing sound a moment after the sound starts.
  setTimeout(() => {
    soundRecheck = true;
    checkSupport();
  }, 1200);
}
let supportShown: 'none' | 'banner' | 'interstitial' = 'none';

/** The page asked to lock the keyboard (so that Esc no longer leaves full screen) and has not been stopped yet. */
let keyboardLocked = false;

/** Has the page taken over the screen (full screen) or the mouse pointer? */
function screenTrapped(): boolean {
  try {
    return doc.fullscreenElement !== null || doc.pointerLockElement !== null;
  } catch {
    return false;
  }
}

/** ... or the keyboard? */
function isTrapped(): boolean {
  return keyboardLocked || screenTrapped();
}

/** Give the screen, the pointer and the loudspeaker back to the person. */
function release(): void {
  try {
    if (doc.fullscreenElement) void doc.exitFullscreen().catch(() => undefined);
  } catch {
    // not in full screen any more
  }
  try {
    if (doc.pointerLockElement) doc.exitPointerLock();
  } catch {
    // nothing to release
  }
  try {
    (navigator as Navigator & { keyboard?: { unlock?: () => void } }).keyboard?.unlock?.();
    keyboardLocked = false;
  } catch {
    // no Keyboard Lock in this browser
  }
  try {
    for (const media of doc.querySelectorAll<HTMLMediaElement>('audio, video')) {
      media.muted = true;
      media.pause();
    }
  } catch {
    // the alarm sound may be played another way; the warning says to close the tab
  }
}

function checkSupport(): void {
  if (!__TOP_FRAME__ || supportShown === 'interstitial' || supportTries >= 6 || !stillAlive()) return;
  const trapped = isTrapped();
  const again = soundRecheck;
  soundRecheck = false;
  if (supportShown === 'banner' && !trapped && !again) return;
  const text = pageText(LIMITS.pageText);
  if (!hasScareHint(text, trapped)) return;
  scareSeen = true;
  supportTries++;
  const request: ContentRequest = trapped && !screenTrapped() ? { type: 'check-support', pageText: text, trapped, keys: true } : { type: 'check-support', pageText: text, trapped };
  void ask<SupportReply>(request, PASSIVE_TIMEOUT_MS).then((reply) => {
    const model = reply ? parseModel(reply.model) : null;
    if (!reply || !model || reply.ui === 'none' || supportShown === 'interstitial') return;
    if (reply.ui === 'interstitial') {
      supportShown = 'interstitial';
      release();
      tell({ type: 'mute', on: true });
      channel?.quiet(true);
      ui.modal(model, (id, h) => {
        if (id === 'leave') {
          leave();
        } else if (id === 'continue') {
          h.close();
          tell({ type: 'mute', on: false });
          channel?.quiet(false);
          tell({ type: 'ack', scope: 'support' });
          report('supportScam', 'proceeded', model);
        }
      });
    } else if (supportShown === 'none') {
      supportShown = 'banner';
      ui.banner(model);
    }
  });
}

// ---------------------------------------------------------------- pages that ask for a security code (top frame)

let codeShown: 'none' | 'banner' | 'page' = 'none';
/** Answers asked for, and page reads, on this page: both capped, because the page text is read again after changes. */
let codeTries = 0;
let codeReads = 0;
let codeText = '';
let codeTimer: ReturnType<typeof setTimeout> | undefined;

/** What an input field says about itself (type, autocomplete, name, placeholder, label). */
function fieldInfo(node: unknown): FieldInfo | null {
  if (!(node instanceof HTMLInputElement)) return null;
  let label = node.getAttribute('aria-label') ?? '';
  try {
    for (const l of node.labels ?? []) label += ` ${l.textContent ?? ''}`;
  } catch {
    // no labels
  }
  const attr = (name: string): string => clip(node.getAttribute(name) ?? '', 200);
  return { tag: 'input', type: node.type, autocomplete: attr('autocomplete'), name: attr('name'), id: attr('id'), placeholder: attr('placeholder'), label: clip(label, 200), inputMode: attr('inputmode'), maxLength: node.maxLength };
}

/**
 * Placeholders and spoken labels of the boxes on the page ("Card number", "Enter code"). People see
 * them, but they are not part of the page's text, and scam pages often label their boxes this way only.
 */
function fieldWords(): string {
  const out: string[] = [];
  try {
    for (const node of queryDeep<HTMLInputElement>('input:not([type="hidden" i]), textarea', 200)) {
      if (out.length >= 40) break;
      if (node.offsetParent === null && node.getClientRects().length === 0) continue; // not shown
      const words = [node.getAttribute('placeholder') ?? '', node.getAttribute('aria-label') ?? ''].map((x) => clip(x.trim(), 80)).filter((x, i, all) => x !== '' && all.indexOf(x) === i);
      if (words.length > 0) out.push(words.join(' / '));
    }
  } catch {
    // the page's own text is still checked
  }
  return out.join('\n');
}

/** Does the page ask for a code that would reach someone else? The engine decides; this only reads the page. */
function checkCodeRelay(): void {
  codeTimer = undefined;
  if (!__TOP_FRAME__ || codeShown === 'page' || codeTries >= 5 || codeReads >= 15 || !stillAlive()) return;
  codeReads++;
  const fields = fieldWords();
  const text = clip(fields === '' ? pageText(LIMITS.pageText) : `${pageText(LIMITS.pageText - fields.length - 1)}\n${fields}`, LIMITS.pageText);
  if (text === codeText || !hasCodeRelayHint(text.toLowerCase())) return;
  codeText = text;
  codeTries++;
  void ask<CodeRelayReply>({ type: 'check-code-relay', pageText: text }, PASSIVE_TIMEOUT_MS).then((reply) => {
    const model = reply ? parseModel(reply.model) : null;
    if (!reply || !model || reply.ui === 'none' || codeShown === 'page') return;
    if (reply.ui === 'page') {
      codeShown = 'page';
      ui.modal(model, (id, h) => {
        if (id === 'leave') {
          leave();
        } else if (id === 'continue') {
          h.close();
          tell({ type: 'ack', scope: 'code' });
          report('codeRelay', 'proceeded', model);
        }
      });
    } else if (codeShown === 'none') {
      codeShown = 'banner';
      ui.banner(model);
    }
  });
}

function scheduleCodeCheck(delay: number): void {
  if (codeTimer === undefined && codeShown !== 'page') codeTimer = setTimeout(checkCodeRelay, delay);
}

/** The person went to type into a one-time-code field: read the page again now (the code step often appears later). */
function codeFieldFocused(e: Event): void {
  if (!__TOP_FRAME__ || codeShown === 'page') return;
  const info = fieldInfo(eventField(e));
  if (info && isCodeField(info)) checkCodeRelay();
}

// ---------------------------------------------------------------- wiring

function poke(): void {
  loadSettings();
  const now = Date.now();
  if (now - lastVerify > 1000) {
    lastVerify = now;
    channel?.verify(); // "re-check on use": are our clipboard hooks still in place?
  }
}

function onKeyDown(e: Event): void {
  if (!e.isTrusted || ui.owns(e)) return;
  const ke = e as KeyboardEvent;
  const key = typeof ke.key === 'string' ? ke.key.toLowerCase() : '';
  if (((ke.ctrlKey || ke.metaKey) && (key === 'c' || key === 'x' || key === 'insert')) || (ke.shiftKey && key === 'delete')) lastCopyKey = Date.now();
  poke();
  loginBlocks(e);
}

function onWindowFocus(e: Event): void {
  if (e.isTrusted && e.target === w) lastWindowFocus = Date.now();
}

function onWindowBlur(e: Event): void {
  if (e.isTrusted && e.target === w) lastWindowBlur = Date.now();
}

function onTrusted(e: Event): void {
  if (!e.isTrusted || ui.owns(e)) return;
  if (e.type === 'contextmenu') lastMenu = Date.now();
  else if (e.type === 'pointerdown') {
    poke();
    scheduleWindowScan();
    scareClick();
  }
  else {
    if (e.type === 'focusin') codeFieldFocused(e);
    loginBlocks(e);
  }
}

function onFrameField(e: Event): void {
  if (e.isTrusted) loginBlocks(e);
}

const channel = idle ? null : createIsoChannel(w, (bytes) => crypto.getRandomValues(bytes), onUp);

/** (Re-)attach every listener. Adding the same listener twice is a no-op, so this is safe to repeat. */
function attach(): void {
  channel?.ensure();
  for (const type of ['copy', 'cut', 'beforecopy', 'beforecut']) w.addEventListener(type, onCopyCapture, true);
  w.addEventListener('copy', onCopyBubble, false);
  w.addEventListener('cut', onCopyBubble, false);
  w.addEventListener('paste', onPaste, true);
  w.addEventListener('drop', onDrop, true);
  w.addEventListener('keydown', onKeyDown, true);
  for (const type of ['pointerdown', 'contextmenu']) w.addEventListener(type, onTrusted, true);
  w.addEventListener('focus', onWindowFocus, true);
  w.addEventListener('blur', onWindowBlur, true);
  try {
    // Chrome and Edge 2025+; missing on plain-http pages and in Firefox, where only the hooks and copy events remain.
    (navigator.clipboard as EventTarget | undefined)?.addEventListener('clipboardchange', onClipboardChange);
  } catch {
    // no such event here
  }
  // 0.14.0: a sign-in form inside a sub-frame is checked when its password box gets focus (no scanning in frames).
  if (!__TOP_FRAME__) for (const type of ['focusin', 'beforeinput']) w.addEventListener(type, onFrameField, true);
  // 0.15.0 (C4): forms filled by a password manager without focus, in frames and in the top frame.
  for (const type of ['input', 'change']) w.addEventListener(type, onFill, true);
  if (__TOP_FRAME__) {
    for (const type of ['focusin', 'beforeinput', 'drop']) w.addEventListener(type, onTrusted, true);
    w.addEventListener('hashchange', checkAuth, true);
    w.addEventListener('popstate', checkAuth, true);
  }
}
if (!idle) {
  attach();

  // document.open() wipes every listener on the window, ours included. It also replaces the
  // document's children, which this observer sees, so the listeners are put back at once.
  new MutationObserver(() => {
    attach();
    ui.reattach();
  }).observe(doc, { childList: true });
}

if (__TOP_FRAME__) {
  checkAuth();
  const start = (): void => {
    scanForPassword();
    scheduleWindowScan(1200);
    if (doc.documentElement) {
      new MutationObserver(() => {
        if (scanTimer === undefined) scanTimer = setTimeout(scanForPassword, 700);
        scheduleWindowScan(900);
        scheduleCodeCheck(2500);
      }).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type'] });
    }
    for (const delay of [900, 4000, 10_000]) setTimeout(checkLure, delay);
    for (const delay of [1500, 6000]) setTimeout(checkSupport, delay);
    for (const delay of [2500, 9000]) setTimeout(checkHiddenPrompt, delay);
    scheduleCodeCheck(1800);
    // A page that takes over the screen or the pointer is checked at that moment.
    for (const type of ['fullscreenchange', 'pointerlockchange']) doc.addEventListener(type, checkSupport, true);
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  // Warnings triggered inside a sub-frame are drawn here, where there is room for them.
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (sender.tab || sender.id !== chrome.runtime.id || typeof msg !== 'object' || msg === null) return undefined;
      const m = msg as Record<string, unknown>;
      if (m['type'] === 'ask') {
        // A sub-frame's warning that needs an answer (for example a secret pasted into an AI chat inside a frame).
        const asked = parseModel(m['model']);
        if (!asked) return undefined;
        ui.modal(asked, (id, h) => {
          h.close();
          sendResponse({ id });
        });
        return true; // the answer comes when the person presses a button
      }
      if (m['type'] !== 'show') return undefined;
      const model = parseModel(m['model']);
      if (!model) return undefined;
      const text = typeof m['text'] === 'string' ? m['text'] : '';
      const note = typeof m['note'] === 'string' ? m['note'] : '';
      if (model.kind === 'paste-block') void writeClipboard(note).then((ok) => presentBlock(model, text, note, ok));
      else showNotice(model);
      sendResponse({ ok: true });
      return undefined;
    });
  } catch {
    // extension context already gone
  }
}
