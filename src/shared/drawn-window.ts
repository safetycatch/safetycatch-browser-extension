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

/**
 * The page belongs to the same site as the shown sign-in address ("mail.google.com" and
 * "accounts.google.com"). Every listed sign-in host is under a two-label site name ending in
 * ".com", so the site is the last two labels.
 */
function related(shown: string, pageHost: string): boolean {
  const site = norm(shown).split('.').slice(-2).join('.');
  const page = norm(pageHost);
  return page === site || page.endsWith(`.${site}`);
}

/** Text that is only an address, maybe after a padlock: "🔒 https://accounts.google.com/signin". */
const ADDRESS = /^(?:[\u{1F512}\u{1F510}\s]*)(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d{1,5})?(?:[/?#][^\s]*)?$/iu;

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
