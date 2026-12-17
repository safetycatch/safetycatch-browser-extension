// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

// What the shipped scripts must never contain, checked on the built bundles (which include the engine and
// tldts), not only on our own source (round-5 review EXT-F11). The build fails on any hit.

const BANNED: ReadonlyArray<[RegExp, string]> = [
  [/\beval\s*\(/, 'eval('],
  [/new Function\s*\(/, 'new Function('],
  [/XMLHttpRequest/, 'XMLHttpRequest'],
  [/\bWebSocket\s*\(/, 'WebSocket('],
  [/sendBeacon/, 'sendBeacon'],
  [/importScripts/, 'importScripts'],
  [/\.innerHTML\b/, 'innerHTML'],
  [/\.outerHTML\b/, 'outerHTML'],
  [/insertAdjacentHTML/, 'insertAdjacentHTML'],
  [/document\.write\s*\(/, 'document.write('],
];

/** The one allowed network call: reading a catalog packaged with the extension. */
const OWN_FETCH = /\bfetch\(\s*chrome\.runtime\.getURL\(/g;

/** Problems in one built script; an empty list means it is clean. */
export function bundleProblems(js: string): string[] {
  const out: string[] = [];
  for (const [pattern, name] of BANNED) if (pattern.test(js)) out.push(name);
  const fetches = (js.match(/\bfetch\s*\(/g) ?? []).length;
  const own = (js.match(OWN_FETCH) ?? []).length;
  if (fetches > own) out.push(`fetch( of something other than a packaged file (${fetches - own})`);
  return out;
}
