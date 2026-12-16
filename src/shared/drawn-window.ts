// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * "Browser in the browser" (mr.d0x, 2022; still sold in phishing kits): the page draws a fake
 * sign-in pop-up inside itself, with a title bar, a padlock and an address bar that is only text
 * ("https://accounts.google.com/..."), and a frame with the attacker's sign-in form. It looks like
 * a real pop-up window, but it cannot leave the browser window and its "address" cannot be
 * clicked or edited.
 *
 * The content script finds boxes drawn on top of the page that hold a frame or a password field,
 * and passes the short texts inside them here. A box whose text is the address of a well-known
 * sign-in site, on a page of another site, is a fake window.
 */

/** Sign-in pages that fake pop-up windows imitate (identity providers and account sites). All end in ".com" (see `related`). */
const SIGN_IN_HOSTS: readonly string[] = [
  'accounts.google.com',
  'login.microsoftonline.com',
  'login.microsoft.com',
  'login.live.com',
  'account.microsoft.com',
  'appleid.apple.com',
  'idmsa.apple.com',
  'account.apple.com',
  'facebook.com',
  'm.facebook.com',
  'steamcommunity.com',
  'store.steampowered.com',
  'login.steampowered.com',
  'discord.com',
  'github.com',
  'x.com',
  'twitter.com',
  'api.twitter.com',
  'paypal.com',
  'linkedin.com',
  'login.yahoo.com',
  'id.atlassian.com',
  'login.okta.com',
  'auth.openai.com',
  'accounts.binance.com',
  'www.coinbase.com',
  'login.coinbase.com',
];

const norm = (host: string): string => host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

/** True for the address of a well-known sign-in site (with or without "www."). */
export function isSignInHost(host: string): boolean {
  const h = norm(host);
  return SIGN_IN_HOSTS.some((s) => norm(s) === h);
}

/** Two-label endings that are registries, not sites ("example.co.uk" is the site, not "co.uk"). */
const SECOND_LEVEL = /^(?:co|com|net|org|gov|edu|ac|or|ne|go|gob|nic|mil)\.[a-z]{2}$/;

/**
 * The site name of a host, close enough for this check: the last two labels, or three under a
 * country registry such as "co.uk". The service worker checks again with the engine's own
 * registrable-domain function (0.14.0).
 */
function siteOf(host: string): string {
  const labels = norm(host).split('.');
  const two = labels.slice(-2).join('.');
  return SECOND_LEVEL.test(two) && labels.length >= 3 ? labels.slice(-3).join('.') : two;
}

/** Same site: "mail.google.com" and "accounts.google.com". */
function related(shown: string, pageHost: string): boolean {
  if (pageHost === '') return false;
  const site = siteOf(shown);
  const page = norm(pageHost);
  return page === site || page.endsWith(`.${site}`);
}

/** Text that is only an address, maybe after a padlock: "🔒 https://accounts.google.com/signin". */
const ADDRESS = /^(?:[\u{1F512}\u{1F510}\s]*)(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d{1,5})?(?:[/?#][^\s]*)?$/iu;

/** What a drawn box looks like, for {@link judgeDrawnWindow}. */
export interface DrawnBox {
  /** Short texts: leaf texts, joined row texts, and `alt`, `aria-label` and `title` values. */
  texts: readonly string[];
  /** Host of the frame inside the box ('' when the box holds a password field and no frame). */
  frameHost: string;
  /** The box shows a padlock (an emoji, or a picture or SVG named like one). */
  padlock: boolean;
}

/**
 * 0.14.0 (round-2 audit C5): judge a drawn box by its structure first.
 * - An address that is the frame's own site is a real embedded page: nothing.
 * - A well-known sign-in address on a page of another site: `listed` (full-page warning).
 * - Any other plain address, shown with a padlock over a frame from a different site, on a page of a third
 *   site: not listed (a banner). A marketing picture of a browser has no frame and no password box, so it is
 *   never looked at.
 */
export function judgeDrawnWindow(box: DrawnBox, pageHost: string): { host: string; listed: boolean } | null {
  let unlisted: string | null = null;
  for (const raw of box.texts) {
    const text = raw.trim();
    if (text.length < 6 || text.length > 300) continue;
    const host = ADDRESS.exec(text)?.[1];
    if (!host) continue;
    const h = norm(host);
    if (box.frameHost !== '' && related(h, box.frameHost)) return null; // the frame really is that site
    if (related(h, pageHost)) continue;
    if (isSignInHost(h)) return { host: h, listed: true };
    if (unlisted === null && box.padlock && box.frameHost !== '' && h.includes('.')) unlisted = h;
  }
  return unlisted === null ? null : { host: unlisted, listed: false };
}

/**
 * The sign-in site a drawn window pretends to show in its address bar, or null.
 * `texts` are the short texts of the box (leaf elements and read-only fields).
 */
export function fakeWindowHost(texts: readonly string[], pageHost: string): string | null {
  for (const raw of texts) {
    const text = raw.trim();
    if (text.length < 6 || text.length > 300) continue;
    const m = ADDRESS.exec(text);
    const host = m?.[1];
    if (!host || !isSignInHost(host)) continue;
    // A real sign-in page may show its own address; a site may show its own sign-in address.
    if (related(host, pageHost)) continue;
    return norm(host);
  }
  return null;
}
