// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Messages between content scripts / extension pages and the service worker.
 * Every message is validated on arrival: content scripts run inside web pages
 * and are the less trusted side. Text is capped here, before it reaches the
 * engine. Requests that change settings are only accepted from extension pages
 * (the service worker checks the sender, see background/service-worker.ts).
 */

import { PASTE_SOURCES, type AiPasteAction, type LoginUi, type LureUi, type PasteAction, type PasteSource, type SupportUi } from './decisions.ts';
import { cleanRuleIds, isHistoryAction, type HistoryAction } from './history.ts';
import { isLevel, type RiskLevel } from './levels.ts';
import { isModuleId, type ModuleId } from './modules.ts';
import { clip } from './text.ts';

export const LIMITS = {
  /** Same cap as the engine (`MAX_INPUT_CHARS`). */
  text: 100_000,
  pageText: 20_000,
  loginText: 5_000,
  title: 300,
  url: 2_000,
  settingsJson: 200_000,
} as const;

export type ContentRequest =
  | { type: 'check-clipboard'; text: string; pageText: string; source: PasteSource; tampered: boolean }
  | { type: 'check-login'; title: string; pageText: string; referrer: string; frame?: boolean }
  | { type: 'check-auth'; referrer: string }
  /**
   * The page put a text shaped like a device sign-in code on the clipboard. The code itself is not sent.
   * `target`: the device-code page that this page links to or names ('' when it shows none).
   */
  | { type: 'code-handout'; target: string }
  | { type: 'check-page'; pageText: string }
  /** Fake support alert check. `trapped`: the page is in full screen, holds the pointer or locked the keyboard; `keys`: only the keyboard. */
  | { type: 'check-support'; pageText: string; trapped: boolean; keys?: boolean }
  /** The page asked for notification permission; is its text a fake "click Allow" lure? */
  | { type: 'check-push'; pageText: string }
  /** Does the page ask for a security code that will reach someone else (a code-relay page)? */
  | { type: 'check-code-relay'; pageText: string }
  /** 0.15.0: text hidden on the page (not drawn for people) that may speak to AI assistants. */
  | { type: 'check-hidden-prompt'; hidden: string }
  /** A box drawn on the page shows this sign-in site's address as text (a fake pop-up window?). */
  | { type: 'check-window'; shown: string; listed?: boolean }
  | { type: 'mute'; on: boolean }
  /** The person is pasting or dropping a sign-in address that carries a code ("ConsentFix"). */
  | { type: 'check-code-paste'; text: string; read?: boolean }
  | { type: 'check-secrets'; text: string }
  | { type: 'report'; module: ModuleId; action: HistoryAction; level: RiskLevel; ruleIds: string[] }
  | { type: 'ack'; scope: AckScope }
  | { type: 'leave' }
  /** From a sub-frame (which has no warning UI of its own): show this warning in the top frame and return the button pressed. */
  | { type: 'ask-top'; model: unknown }
  /** From a sub-frame: show this notice in the top frame. */
  | { type: 'show-top'; model: unknown };

export type AckScope = 'auth' | 'login' | 'support' | 'code' | 'prompt';
const ACK_SCOPES: readonly string[] = ['auth', 'login', 'support', 'code', 'prompt'];

export type DownloadChoice = 'resume' | 'cancel' | 'delete' | 'keep';

/** 0.13.0: what a trust entry switches off: one protection, or all of them. */
export type TrustScope = 'all' | ModuleId;

export type PageRequest =
  | { type: 'get-state'; url: string }
  | { type: 'set-settings'; settings: unknown }
  | { type: 'set-module'; module: ModuleId; enabled: boolean }
  | { type: 'set-family'; helper: string; strict: boolean }
  | { type: 'add-trust'; pattern: string; duration: string; scope: TrustScope }
  | { type: 'remove-trust'; pattern: string }
  | { type: 'clear-history' }
  | { type: 'import-settings'; json: string }
  | { type: 'download-info'; id: number }
  | { type: 'download-choice'; id: number; choice: DownloadChoice };

/** Replies to content scripts. `model` is a {@link WarningModel}; the receiver re-validates it with `parseModel`. */
export interface ClipboardReply {
  action: PasteAction;
  model?: unknown;
  /** The harmless line that replaces a blocked clipboard. */
  note?: string;
  /** True when the warning was handed to the top frame of the tab (the request came from a sub-frame). */
  shownInTop?: boolean;
}
export interface LoginReply {
  ui: LoginUi;
  /** Full-page warning shown when the person goes to type a password. */
  model?: unknown;
  /** Banner shown straight away. */
  banner?: unknown;
}
export interface AuthReply {
  ui: 'none' | 'banner' | 'interstitial';
  model?: unknown;
}
export interface HandoutReply {
  ui: 'none' | 'banner';
  model?: unknown;
}
export interface PageReply {
  ui: LureUi;
  model?: unknown;
}
export interface SupportReply {
  ui: SupportUi;
  model?: unknown;
}
export interface PushReply {
  ui: 'none' | 'banner';
  model?: unknown;
}
export interface CodeRelayReply {
  /** `page`: full-page warning (the whole story is on the page); `banner`: one sentence asks for a code. */
  ui: 'none' | 'banner' | 'page';
  model?: unknown;
}
export interface HiddenPromptReply {
  /** 0.15.0: `page` when the hidden text also carries a command the engine rates high or worse. */
  ui: 'none' | 'banner' | 'page';
  model?: unknown;
}
export interface WindowReply {
  /** 0.14.0: `banner` for an address that is not a well-known sign-in site. */
  ui: 'none' | 'modal' | 'banner';
  model?: unknown;
}

export interface CodePasteReply {
  action: 'allow' | 'prompt';
  model?: unknown;
}

export interface SecretsReply {
  action: AiPasteAction;
  redacted?: string;
  model?: unknown;
}

/** Service worker to the top frame of a tab: show a warning that a sub-frame triggered. */
export interface ShowPush {
  type: 'show';
  model: unknown;
  text: string;
  note: string;
}

/** Service worker to the top frame of a tab: show a warning for a sub-frame and answer with the button pressed. */
export interface AskPush {
  type: 'ask';
  model: unknown;
}

const s = (v: unknown, max: number): string => (typeof v === 'string' ? clip(v, max) : '');

/** Validate a message from a content script. Returns null for anything unexpected. */
export function parseContentRequest(raw: unknown): ContentRequest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  switch (r['type']) {
    case 'check-clipboard': {
      if (typeof r['text'] !== 'string') return null;
      const source = (PASTE_SOURCES as readonly unknown[]).includes(r['source']) ? (r['source'] as PasteSource) : 'programmatic';
      return { type: 'check-clipboard', text: clip(r['text'], LIMITS.text), pageText: s(r['pageText'], LIMITS.pageText), source, tampered: r['tampered'] === true };
    }
    case 'check-login':
      return { type: 'check-login', title: s(r['title'], LIMITS.title), pageText: s(r['pageText'], LIMITS.loginText), referrer: s(r['referrer'], LIMITS.url), ...(r['frame'] === true ? { frame: true } : {}) };
    case 'check-auth':
      return { type: 'check-auth', referrer: s(r['referrer'], LIMITS.url) };
    case 'code-handout':
      return { type: 'code-handout', target: s(r['target'], LIMITS.url) };
    case 'check-page':
      if (typeof r['pageText'] !== 'string') return null;
      return { type: 'check-page', pageText: clip(r['pageText'], LIMITS.pageText) };
    case 'check-support':
      if (typeof r['pageText'] !== 'string') return null;
      return r['keys'] === true
        ? { type: 'check-support', pageText: clip(r['pageText'], LIMITS.pageText), trapped: r['trapped'] === true, keys: true }
        : { type: 'check-support', pageText: clip(r['pageText'], LIMITS.pageText), trapped: r['trapped'] === true };
    case 'check-push':
      if (typeof r['pageText'] !== 'string') return null;
      return { type: 'check-push', pageText: clip(r['pageText'], LIMITS.pageText) };
    case 'check-code-relay':
      if (typeof r['pageText'] !== 'string') return null;
      return { type: 'check-code-relay', pageText: clip(r['pageText'], LIMITS.pageText) };
    case 'check-hidden-prompt':
      if (typeof r['hidden'] !== 'string') return null;
      return { type: 'check-hidden-prompt', hidden: clip(r['hidden'], LIMITS.pageText) };
    case 'mute':
      return typeof r['on'] === 'boolean' ? { type: 'mute', on: r['on'] } : null;
    case 'check-window':
      if (typeof r['shown'] !== 'string') return null;
      return typeof r['listed'] === 'boolean' ? { type: 'check-window', shown: clip(r['shown'], 300), listed: r['listed'] } : { type: 'check-window', shown: clip(r['shown'], 300) };
    case 'check-code-paste':
      if (typeof r['text'] !== 'string') return null;
      return r['read'] === true ? { type: 'check-code-paste', text: clip(r['text'], 9000), read: true } : { type: 'check-code-paste', text: clip(r['text'], 9000) };
    case 'check-secrets':
      if (typeof r['text'] !== 'string') return null;
      return { type: 'check-secrets', text: clip(r['text'], LIMITS.text) };
    case 'report':
      if (!isModuleId(r['module']) || !isHistoryAction(r['action']) || !isLevel(r['level'])) return null;
      return { type: 'report', module: r['module'], action: r['action'], level: r['level'], ruleIds: cleanRuleIds(r['ruleIds']) };
    case 'ack':
      return typeof r['scope'] === 'string' && ACK_SCOPES.includes(r['scope']) ? { type: 'ack', scope: r['scope'] as AckScope } : null;
    case 'leave':
      return { type: 'leave' };
    case 'ask-top':
    case 'show-top':
      // The model is checked again (parseModel) by the top frame before anything is shown.
      return typeof r['model'] === 'object' && r['model'] !== null ? { type: r['type'], model: r['model'] } : null;
    default:
      return null;
  }
}

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2 ** 31;

/** Validate a message from the popup, the options page or the download prompt. */
export function parsePageRequest(raw: unknown): PageRequest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  switch (r['type']) {
    case 'get-state':
      return { type: 'get-state', url: s(r['url'], LIMITS.url) };
    case 'set-settings':
      return typeof r['settings'] === 'object' && r['settings'] !== null ? { type: 'set-settings', settings: r['settings'] } : null;
    case 'set-module':
      return isModuleId(r['module']) && typeof r['enabled'] === 'boolean' ? { type: 'set-module', module: r['module'], enabled: r['enabled'] } : null;
    case 'set-family':
      return typeof r['helper'] === 'string' && typeof r['strict'] === 'boolean' ? { type: 'set-family', helper: clip(r['helper'], 300), strict: r['strict'] } : null;
    case 'add-trust':
      if (typeof r['pattern'] !== 'string' || typeof r['duration'] !== 'string') return null;
      // An unknown scope is refused rather than read as "all".
      if (r['scope'] !== undefined && r['scope'] !== 'all' && !isModuleId(r['scope'])) return null;
      return { type: 'add-trust', pattern: clip(r['pattern'], 300), duration: clip(r['duration'], 20), scope: (r['scope'] as TrustScope | undefined) ?? 'all' };
    case 'remove-trust':
      return typeof r['pattern'] === 'string' ? { type: 'remove-trust', pattern: clip(r['pattern'], 300) } : null;
    case 'clear-history':
      return { type: 'clear-history' };
    case 'import-settings':
      return typeof r['json'] === 'string' && r['json'].length <= LIMITS.settingsJson ? { type: 'import-settings', json: r['json'] } : null;
    case 'download-info':
      return isId(r['id']) ? { type: 'download-info', id: r['id'] } : null;
    case 'download-choice': {
      const c = r['choice'];
      return isId(r['id']) && (c === 'resume' || c === 'cancel' || c === 'delete' || c === 'keep') ? { type: 'download-choice', id: r['id'], choice: c } : null;
    }
    default:
      return null;
  }
}

/** Names of the request types a content script may send. Everything else needs an extension page as sender. */
export const CONTENT_TYPES: readonly string[] = ['check-clipboard', 'check-login', 'check-auth', 'code-handout', 'check-page', 'check-support', 'check-push', 'check-code-relay', 'check-hidden-prompt', 'check-window', 'check-code-paste', 'check-secrets', 'report', 'ack', 'leave', 'mute', 'ask-top', 'show-top'];

export function isContentType(raw: unknown): boolean {
  return typeof raw === 'object' && raw !== null && CONTENT_TYPES.includes((raw as Record<string, unknown>)['type'] as string);
}
