// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Device-code lure pages. In 2026 most device-code scams no longer send the
 * code by message: a web page asks the identity provider for a fresh code when
 * the person clicks, copies it to the clipboard and opens the provider's real
 * "enter the code" page (Microsoft Security Blog, 2026-04-06; Push Security,
 * 2026-11-05).
 *
 * Two small pure pieces live here:
 *  - `looksLikeUserCode`: is this copied text shaped like such a code?
 *  - a short list of "this site handed out a code" marks. A mark holds the
 *    site's host name, a time and whether the page pointed at a device-code
 *    page; never the code. It lives in memory-only session storage for 15
 *    minutes (the lifetime of a device code).
 *
 * The shape test is generous on purpose: a coupon or an order number has the
 * same shape. A mark alone shows nothing to the person. It only matters when
 * the same person reaches a real device-code page shortly after.
 */

/** Device codes stop working after 15 minutes (RFC 8628 leaves the lifetime to the provider; Microsoft, GitHub and Google use 15). */
export const HANDOUT_MS = 15 * 60 * 1000;
const MAX_HANDOUTS = 20;
const HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;

const GROUPED_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const PLAIN_RE = /^[A-Z0-9]{8,9}$/;

/**
 * Is the whole text one code of the kind device sign-in pages ask for:
 * `ABCD-1234`, or 8 to 9 capital letters and digits? Digits alone (a date, a
 * phone number) do not count.
 */
export function looksLikeUserCode(text: unknown): boolean {
  if (typeof text !== 'string' || text.length > 40) return false;
  const t = text.trim();
  return (GROUPED_RE.test(t) || PLAIN_RE.test(t)) && /[A-Z]/.test(t);
}

/** `t`: when a page on the host last put a code-shaped text on the clipboard (ms); `p`: it also linked to, or named, a device-code page. */
interface Handout {
  t: number;
  p: boolean;
}
export type Handouts = Record<string, Handout>;

/** Validate marks read back from session storage and drop the ones that are too old. */
export function sanitizeHandouts(raw: unknown, now: number): Handouts {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Handouts = {};
  for (const [host, value] of Object.entries(raw as Record<string, unknown>).slice(0, MAX_HANDOUTS * 2)) {
    if (!HOST_RE.test(host) || typeof value !== 'object' || value === null) continue;
    const { t, p } = value as Record<string, unknown>;
    if (typeof t === 'number' && t <= now && now - t < HANDOUT_MS) out[host] = { t, p: p === true };
  }
  return out;
}

/** Remember that a page on `host` handed out a code now. Keeps the newest marks only; "pointed at a device page" sticks while the mark lives. */
export function addHandout(marks: Handouts, host: string, now: number, pointed: boolean): Handouts {
  const h = host.toLowerCase();
  if (!HOST_RE.test(h)) return marks;
  const old = sanitizeHandouts(marks, now);
  const next = Object.entries({ ...old, [h]: { t: now, p: pointed || old[h]?.p === true } })
    .sort((a, b) => b[1].t - a[1].t)
    .slice(0, MAX_HANDOUTS);
  return Object.fromEntries(next);
}

/** Sites that handed out a code in the last 15 minutes, newest first. */
export function recentHandouts(marks: Handouts, now: number): Array<{ host: string; pointed: boolean }> {
  return Object.entries(sanitizeHandouts(marks, now))
    .sort((a, b) => b[1].t - a[1].t)
    .map(([host, mark]) => ({ host, pointed: mark.p }));
}
