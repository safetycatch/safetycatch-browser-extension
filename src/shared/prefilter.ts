// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Cheap local pre-filters. They run in the content script (isolated world) so
 * that ordinary pages never wake the service worker. They are deliberately
 * generous: a "yes" only means "ask the engine", and the engine decides.
 * All patterns are linear-time (no nested unbounded quantifiers) and inputs
 * are capped before matching.
 */

import { AUTH_HINTS, DEVICE_HINTS } from './engine-tables.ts';
import { clip, hasHidden } from './text.ts';

const MAX_SCAN = 20_000;

const SINGLE_URL_RE = /^https?:\/\/[^\s"'<>`|;&$(){}\\^]{1,2000}$/i;
/**
 * Shell operators, UNC and drive paths, environment variables, option flags (also written with an en or em dash,
 * which PowerShell accepts), the PowerShell call operator at the start of a line, and .NET static calls.
 */
const SHELL_CHARS_RE =
  /[|;`$<>^]|&&|\\\\|\b[a-z]:\\|%[a-z_][a-z0-9_]{1,40}%|\s[-\u2013\u2014\u2015]{1,2}[a-z]|\s\/[a-z]\b|(?:^|\n)[ \t]*(?:&[ \t]*[('"$.\\]|\.[ \t]*\(|\.\\)|\]::[a-z]/i;
/**
 * Program and API names that are rare in ordinary prose. 0.11.0: widened after the third audit found commands the
 * engine rates high that never reached it (WebClient downloads, BITS, gcm wildcards, hh, installutil, Secure
 * Preferences sideloading, remote-access installs). A test runs every one of those through the engine as well.
 */
const COMMAND_WORD_RE =
  /(?:^|[^a-z0-9])(?:powershell|pwsh|cmd|mshta|rundll32|regsvr32|certutil|bitsadmin|msiexec|wscript|cscript|conhost|forfiles|schtasks|wmic|curl|wget|bash|zsh|osascript|python3?|perl|iex|iwr|irm|invoke-[a-z]{3,20}|start-process|saps|explorer|nslookup|finger|tftp|base64|xattr|chmod|sudo|launchctl|new-object|net\.webclient|webclient|httpclient|download(?:string|file|data)|start-bitstransfer|gcm|get-command|get-alias|hh|installutil|regasm|regsvcs|syncappvpublishingserver|mavinject|pcalua|odbcconf|cmstp|cmdkey|msbuild|winget|choco|secure preferences|load-extension|anydesk|teamviewer|screenconnect|rustdesk|ultraviewer)(?:\.exe|\.vbs)?(?![a-z0-9])|\bstart\s+(?:"[^"\n]{0,80}"\s+)?[^\s"'|&;]{1,120}\.(?:exe|msi|hta|lnk|bat|cmd|vbs|js|jse|wsf|scr|ps1|chm|cpl)\b/i;
const BLOB_RE = /[A-Za-z0-9+/]{80}/;
const PADDING_RE = / {20}/;
const SCHEME_RE = /\b(?:file|search-ms|ms-[a-z]{2,20}|javascript|vbscript|data|applescript):/i;

/**
 * Does copied text need a real check? False only for text that is clearly not
 * a command: very short text, a single web link, or plain prose.
 */
export function needsCommandCheck(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t.length < 8) return false;
  if (t.length > MAX_SCAN) return true;
  if (SINGLE_URL_RE.test(t)) return false;
  return hasHidden(t) || SHELL_CHARS_RE.test(t) || COMMAND_WORD_RE.test(t) || BLOB_RE.test(t) || PADDING_RE.test(t) || SCHEME_RE.test(t);
}

const RUNNER_RE =
  /(?:^|[^a-z0-9])(?:powershell|pwsh|mshta|rundll32|regsvr32|certutil|bitsadmin|msiexec|wscript|cscript|conhost|cmd(?:\.exe)?\s+\/[ck]|curl|wget|iwr|irm|iex|invoke-(?:expression|webrequest|restmethod)|bash|osascript)(?![a-z0-9])/i;
const FETCH_OR_HIDE_RE = /https?:\/\/|\\\\[a-z0-9.-]{1,80}\\|\s-e(?:nc|ncodedcommand)?\s|\s-w(?:indowstyle)?\s+h|\|\s*(?:iex|sh|bash|zsh|cmd)\b|base64/i;

/**
 * Small local heuristic used ONLY when the engine cannot be reached: does the
 * text look like a command that fetches or hides something? It is no
 * replacement for the engine; it stops "make the check fail" from being a bypass.
 */
export function looksRunnable(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const t = clip(text, MAX_SCAN);
  return RUNNER_RE.test(t) && FETCH_OR_HIDE_RE.test(t);
}

const SECRET_HINT_RE = new RegExp(
  [
    '-----BEGIN [A-Z ]{0,30}PRIVATE KEY',
    '\\bA(?:KIA|SIA|BIA|CCA)[0-9A-Z]{12}',
    '\\bgh[pousr]_[A-Za-z0-9]{20}',
    '\\bgithub_pat_',
    '\\bgl(?:pat|dt|rt|ptt|cbt|oas|ft|imt|agent|soat)-',
    '\\bsk-[A-Za-z0-9_-]{16}',
    '\\b[sr]k_live_',
    '\\bxox[a-z]-',
    '\\bxapp-',
    'hooks\\.slack\\.com/(?:services|workflows|triggers)/',
    '\\bbearer\\s+[A-Za-z0-9._~+/=-]{16}',
    'authorization\\b["\']?\\s{0,3}[:=]',
    '\\bya29\\.',
    '\\bGOCSPX-',
    '\\bwhsec_',
    '\\bSG\\.[A-Za-z0-9_-]{10}',
    '\\bnpm_[A-Za-z0-9]{20}',
    '\\bpypi-',
    '\\bhf_[A-Za-z0-9]{20}',
    '\\bAIza[0-9A-Za-z_-]{20}',
    '\\beyJ[A-Za-z0-9_-]{10,2000}\\.',
    '[a-z][a-z0-9+.-]{1,20}:\\/\\/[^\\s:@/]{1,80}:[^\\s@/]{1,80}@',
    '(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)\\w{0,20}["\']?\\s{0,3}[:=]',
    'AccountKey=',
    '\\b\\d{3}-\\d{2}-\\d{4}\\b',
    '\\b\\d{5}-\\d{7}-\\d\\b',
    '\\b(?:\\d[ -]?){12,19}\\b',
    '\\b[A-Z]{2}\\d{2} ?[A-Z0-9]{4} ?[A-Z0-9 ]{6,30}\\b',
    '\\b\\d{8,10}:[A-Za-z0-9_-]{30}',
    '\\b[MNO][A-Za-z0-9_-]{23,25}\\.[A-Za-z0-9_-]{6}\\.',
  ].join('|'),
  'i',
);
/** Twelve or more short lower-case words in a row: the shape of a wallet recovery phrase. */
const SEED_SHAPE_RE = /(?:\b[a-z]{3,8}\b[ \t\r\n]{1,3}){11}[a-z]{3,8}\b/;

/** Might this pasted text hold a password, key, token or ID number? (The engine decides.) */
export function mightHoldSecret(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  if (text.trim().length < 8) return false;
  if (text.length > 50_000) return true;
  return SECRET_HINT_RE.test(text) || SEED_SHAPE_RE.test(text);
}

/** One sign-in endpoint path, with `{tenant}` standing for one path segment (same rule as the engine). */
function authPathMatches(pattern: string, path: string): boolean {
  if (pattern === '/') return true;
  if (!pattern.includes('{tenant}')) return path === pattern || path.startsWith(pattern.endsWith('/') ? pattern : `${pattern}/`);
  const [before = '', after = ''] = pattern.split('{tenant}');
  if (!path.startsWith(before)) return false;
  const rest = path.slice(before.length);
  const slash = rest.indexOf('/');
  if (slash < 1 || slash > 128) return false;
  const tail = rest.slice(slash);
  return tail === after || tail.startsWith(after.endsWith('/') ? after : `${after}/`);
}

/**
 * Could this address be a device-code or app-approval (OAuth) page? The engine
 * decides; the endpoint list comes from the engine's own tables
 * (scripts/engine-tables.ts).
 */
export function isAuthUrlCandidate(url: unknown): boolean {
  return matchesHints(url, AUTH_HINTS);
}

/** Is this the address of a device-code page (where a typed code adds a device or an app to the account)? */
export function isDeviceUrlCandidate(url: unknown): boolean {
  return matchesHints(url, DEVICE_HINTS);
}

const ADDRESS_IN_TEXT_RE = /(?:https?:\/\/)?(?:[a-z0-9-]{1,63}\.){1,4}[a-z]{2,24}\/[a-z0-9/._~%-]{1,120}/gi;

/** The first device-code page that the text names, with or without "https://" ("go to microsoft.com/devicelogin"); '' when none. */
export function findDeviceAddress(text: unknown): string {
  if (typeof text !== 'string') return '';
  let seen = 0;
  for (const m of clip(text, MAX_SCAN).matchAll(ADDRESS_IN_TEXT_RE)) {
    if (++seen > 200) break;
    const address = m[0].replace(/[.,;:!?]+$/, '');
    const url = /^https?:\/\//i.test(address) ? address : `https://${address}`;
    if (isDeviceUrlCandidate(url)) return url;
  }
  return '';
}

function matchesHints(url: unknown, hints: typeof AUTH_HINTS): boolean {
  if (typeof url !== 'string' || url.length > 8000) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase();
  const path = u.pathname.toLowerCase();
  return hints.some((e) => (e.host !== undefined ? e.host === host : e.hostRe?.test(host) === true) && e.paths.some((p) => authPathMatches(p, path)));
}

const INSTRUCTION_HINT_RE =
  /win(?:dows)?\s*(?:key\s*)?\+\s*[rx]\b|ctrl\s*\+\s*v|cmd\s*\+\s*(?:v|space)|⌘|powershell|terminal|command prompt|run (?:dialog|box)|paste|download|install|\bcurl\b|copy (?:the|this|and)|pega[r ]|descarg|télécharg|coller|colar|baix[ae]|tempel|unduh|einfügen|herunterladen|yapıştır|встав|скача|الصق|تحميل|डाउनलोड|पेस्ट/i;

/** Does page text mention pasting, running or downloading at all? Used only on publish-anything platforms. */
export function hasInstructionHint(text: unknown): boolean {
  return typeof text === 'string' && INSTRUCTION_HINT_RE.test(clip(text, MAX_SCAN));
}

const SCARE_HINT_RE =
  /virus|trojan|spyware|malware|infect|locked|blocked|defender|security (?:alert|warning)|error (?:code )?#|bloquead|infectad|bloqué|infecté|verrouillé|gesperrt|infiziert|bloccato|terinfeksi|diblokir|dikunci|ウイルス|ロック/i;
const PHONE_HINT_RE = /\+?\(?\d[\d ().-]{7,16}\d/;

/**
 * Does page text hold both a scare word and something like a phone number? Cheap gate before the fake-support check.
 * 0.14.0: on a page that has taken over the screen or the keyboard, a scare word alone is enough to ask, because
 * some of these pages push a "repair tool" download instead of a number (the engine then decides).
 */
export function hasScareHint(text: unknown, trapped = false): boolean {
  if (typeof text !== 'string') return false;
  const t = clip(text, MAX_SCAN);
  return (trapped || PHONE_HINT_RE.test(t)) && SCARE_HINT_RE.test(t);
}
