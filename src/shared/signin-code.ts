// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * "ConsentFix" (Push Security, December 2025): a page has you sign in to a real Microsoft (or
 * other) app whose sign-in ends on a "localhost" address, then asks you to copy that address from
 * the address bar and paste or drag it back into the page. The address holds a one-time
 * authorisation code, and with it the page signs in as you, with no password or second factor.
 *
 * Pasting such an address is only normal into a program running on your own computer, so the
 * guard stays quiet on localhost pages.
 */

/** A loopback host: localhost, 127.x.x.x or [::1]. */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return h === 'localhost' || h.endsWith('.localhost') || /^127(?:\.\d{1,3}){3}$/.test(h) || h === '[::1]' || h === '::1';
}

/**
 * Sign-in results that are meant for an app on your own computer: a loopback address, or the
 * Microsoft "native client" page, with an authorisation code or token in it. 0.8: also the VS Code
 * redirect pages that show the code for the person to copy (Volexity, April 2025: Microsoft 365
 * OAuth phishing that ends on insiders.vscode.dev/redirect or vscode-redirect.azurewebsites.net).
 */
const CODE_LINK =
  /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d{1,5})?\/\S*?[?&#](?:code|access_token|id_token)=[^&#\s]{8,}|^https:\/\/login\.microsoftonline\.com\/[^/\s]+\/oauth2\/nativeclient\S*?[?&#]code=[^&#\s]{8,}|^https:\/\/(?:insiders\.vscode\.dev\/redirect|vscode\.dev\/redirect|vscode-redirect\.azurewebsites\.net\/)\S*?[?&#]code=[^&#\s]{8,}/i;

/** True when the text is (only) a sign-in address that carries a code for a local app. */
export function isSignInCodeLink(text: string): boolean {
  const t = text.trim();
  if (t.length < 20 || t.length > 8000 || /\s/.test(t)) return false;
  return CODE_LINK.test(t);
}
