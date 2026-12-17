// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

import { sanitizeTrustList, type TrustEntry } from './allowlist.ts';
import { MODULE_IDS, type ModuleId } from './modules.ts';
import { formatSitePattern, parseSitePattern } from './sites.ts';
import { clip } from './text.ts';

const SETTINGS_VERSION = 1;
export const SETTINGS_KEY = 'settings';

/** `auto` follows the browser language. */
export const LANGUAGE_CHOICES = ['auto', 'en', 'es', 'fr', 'pt', 'ar', 'hi', 'ur', 'id'] as const;

/** AI chat sites where pasted text is checked for secrets. Editable on the options page. */
export const DEFAULT_AI_SITES: readonly string[] = [
  'chatgpt.com',
  'claude.ai',
  'gemini.google.com',
  'copilot.microsoft.com',
  'perplexity.ai',
  'chat.deepseek.com',
  'grok.com',
  'poe.com',
  'chat.mistral.ai',
  'huggingface.co/chat',
  'meta.ai',
];

export const MAX_AI_SITES = 100;
export const MAX_IMPORT_CHARS = 200_000;
export const EXPORT_APP = 'safetycatch-browser-extension';

export interface Settings {
  version: 1;
  modules: Record<ModuleId, boolean>;
  aiSites: string[];
  language: string;
  allowlist: TrustEntry[];
  /** Family safety: someone to ask, named on every full-page warning ("Not sure? Ask Sam before you go on"). Empty: no line. */
  helper: string;
  /** Family safety: full-page warnings offer no "continue anyway". */
  strict: boolean;
}

const MAX_HELPER = 60;

/** A helper's name (and perhaps a phone number) as one plain line: no control, invisible or bidi characters, single spaces, capped. */
export function sanitizeHelper(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const plain = raw.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
  return clip(plain, MAX_HELPER).trim();
}

export function defaultSettings(): Settings {
  const modules = {} as Record<ModuleId, boolean>;
  for (const id of MODULE_IDS) modules[id] = true;
  return { version: SETTINGS_VERSION, modules, aiSites: [...DEFAULT_AI_SITES], language: 'auto', allowlist: [], helper: '', strict: false };
}

/** Normalise, de-duplicate and cap a list of AI-chat sites. Anything that is not an array gives the defaults. */
export function sanitizeAiSites(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_AI_SITES];
  const out: string[] = [];
  for (const item of raw.slice(0, MAX_AI_SITES * 3)) {
    const p = parseSitePattern(item);
    if (!p) continue;
    const s = formatSitePattern(p);
    if (!out.includes(s)) out.push(s);
    if (out.length >= MAX_AI_SITES) break;
  }
  return out;
}

/**
 * Build a valid settings object from anything (storage contents, an imported
 * file). Unknown fields are dropped, wrong types fall back to the defaults,
 * and protections default to ON so damaged storage never silently disables them.
 */
export function sanitizeSettings(raw: unknown, now: number): Settings {
  const base = defaultSettings();
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const mods = typeof r['modules'] === 'object' && r['modules'] !== null ? (r['modules'] as Record<string, unknown>) : {};
  for (const id of MODULE_IDS) if (mods[id] === false) base.modules[id] = false;
  if ('aiSites' in r) base.aiSites = sanitizeAiSites(r['aiSites']);
  if (typeof r['language'] === 'string' && (LANGUAGE_CHOICES as readonly string[]).includes(r['language'])) base.language = r['language'];
  base.allowlist = sanitizeTrustList(r['allowlist'], now);
  base.helper = sanitizeHelper(r['helper']);
  base.strict = r['strict'] === true;
  return base;
}

/**
 * Settings an administrator or a family member set through browser policy
 * (`chrome.storage.managed`, see docs/MANAGED.md). They override the person's own
 * choices and cannot be changed on the options page.
 */
export interface ManagedPolicy {
  helper?: string;
  strict?: boolean;
  modules?: Partial<Record<ModuleId, boolean>>;
}

/** Read a policy object; anything unknown or of the wrong type is ignored. */
export function parseManaged(raw: unknown): ManagedPolicy {
  const out: ManagedPolicy = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (typeof r['helper'] === 'string') out.helper = sanitizeHelper(r['helper']);
  if (typeof r['strict'] === 'boolean') out.strict = r['strict'];
  if (typeof r['modules'] === 'object' && r['modules'] !== null && !Array.isArray(r['modules'])) {
    const m = r['modules'] as Record<string, unknown>;
    const mods: Partial<Record<ModuleId, boolean>> = {};
    for (const id of MODULE_IDS) if (typeof m[id] === 'boolean') mods[id] = m[id] as boolean;
    if (Object.keys(mods).length > 0) out.modules = mods;
  }
  return out;
}

/** Settings about to be saved, with every field a policy fixes put back to the person's own stored value, so a policy is never written into them. */
export function keepLocked(next: Settings, stored: Settings, locked: readonly string[]): Settings {
  const out: Settings = { ...next, modules: { ...next.modules } };
  for (const key of locked) {
    if (key === 'helper') out.helper = stored.helper;
    else if (key === 'strict') out.strict = stored.strict;
    else if (key.startsWith('modules.')) {
      const id = key.slice('modules.'.length) as ModuleId;
      if (id in out.modules) out.modules[id] = stored.modules[id];
    }
  }
  return out;
}

/** The settings in force, and the names of the ones a policy fixed (`helper`, `strict`, `modules.<id>`). */
export function applyManaged(settings: Settings, policy: ManagedPolicy): { settings: Settings; locked: string[] } {
  const locked: string[] = [];
  const out: Settings = { ...settings, modules: { ...settings.modules } };
  if (policy.helper !== undefined) {
    out.helper = policy.helper;
    locked.push('helper');
  }
  if (policy.strict !== undefined) {
    out.strict = policy.strict;
    locked.push('strict');
  }
  for (const id of MODULE_IDS) {
    const v = policy.modules?.[id];
    if (v === undefined) continue;
    out.modules[id] = v;
    locked.push(`modules.${id}`);
  }
  return { settings: out, locked };
}

/**
 * The settings in force, from the raw stored value and the raw browser-policy value. Content scripts use
 * this so a protection or strict mode fixed by policy holds there too (0.16.0; before, they read only the
 * person's stored settings, which never contain policy values).
 */
export function effectiveSettings(storedRaw: unknown, managedRaw: unknown, now: number): Settings {
  return applyManaged(sanitizeSettings(storedRaw, now), parseManaged(managedRaw)).settings;
}

/** Serialise settings for the "Export settings" button. Contains no history and no page data. */
export function exportSettings(settings: Settings, now: number): string {
  return JSON.stringify({ app: EXPORT_APP, format: SETTINGS_VERSION, exportedAt: new Date(now).toISOString(), settings }, null, 2);
}

export type ImportResult = { ok: true; settings: Settings } | { ok: false; error: 'too-large' | 'not-json' | 'wrong-format' };

/** Parse an exported file. The content is treated as hostile and passed through {@link sanitizeSettings}. */
export function importSettings(json: unknown, now: number): ImportResult {
  if (typeof json !== 'string') return { ok: false, error: 'wrong-format' };
  if (json.length > MAX_IMPORT_CHARS) return { ok: false, error: 'too-large' };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: 'not-json' };
  }
  if (typeof data !== 'object' || data === null) return { ok: false, error: 'wrong-format' };
  const d = data as Record<string, unknown>;
  if (d['app'] !== EXPORT_APP || typeof d['settings'] !== 'object' || d['settings'] === null) return { ok: false, error: 'wrong-format' };
  return { ok: true, settings: sanitizeSettings(d['settings'], now) };
}
