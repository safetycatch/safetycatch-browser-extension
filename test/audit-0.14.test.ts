// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// 0.14.0: round-2 audit items C4 (sign-in forms in frames), C5 (drawn windows judged by structure), C7 (scare pages
// without a number, tab muted), C8 (ConsentFix lure side) and C11 (clipboard written from the page's own pop-up).
// All hosts are reserved test names; the sign-in "addresses" carry invented codes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changedElsewhere, POPUP_TRIP_MS } from '../src/shared/clip-ledger.ts';
import { decideSupportScam } from '../src/shared/decisions.ts';
import { judgeDrawnWindow } from '../src/shared/drawn-window.ts';
import { parseModel } from '../src/shared/model.ts';
import { hasScareHint } from '../src/shared/prefilter.ts';
import { parseContentRequest, type AuthReply, type CodePasteReply, type LoginReply, type SupportReply, type WindowReply } from '../src/shared/protocol.ts';
import { findSignInCodeLink, hasLoopbackRedirect } from '../src/shared/signin-code.ts';
import { from, harness } from './helpers.ts';
import { decodeUp, encodeUp } from '../src/shared/channel.ts';

// ---------------------------------------------------------------- C4

const framed = (tabUrl: string, frameUrl: string): { tabId: number; frameId: number; tabUrl: string; frameUrl: string } => ({ tabId: 1, frameId: 7, tabUrl, frameUrl });
const loginReq = { type: 'check-login', title: 'PayPal: Log in to your account', pageText: 'Log in to PayPal', referrer: '', frame: true } as const;

test('C4: a look-alike sign-in form inside a frame is judged by the frame address', async () => {
  const h = harness();
  const r = (await h.core.handleContent(loginReq, framed('https://recipes.example/', 'https://paypa1-login.example/embed'))) as LoginReply;
  assert.equal(r.ui, 'intercept');
  assert.ok(JSON.stringify(r.banner).includes('paypa1-login.example'));
});

test('C4: the real sign-in site in a frame, a trusted outer page, and the flag from the top frame stay quiet', async () => {
  const h = harness();
  assert.equal(((await h.core.handleContent(loginReq, framed('https://recipes.example/', 'https://www.paypal.com/signin'))) as LoginReply).ui, 'none');
  // frame: true from the top frame is ignored: the top frame is judged by the tab address as before
  assert.equal(((await h.core.handleContent(loginReq, { ...from('https://www.paypal.com/signin'), frameUrl: 'https://paypa1-login.example/' })) as LoginReply).ui, 'none');
  await h.core.handlePage({ type: 'add-trust', pattern: 'recipes.example', duration: 'day', scope: 'lookalike' });
  assert.equal(((await h.core.handleContent(loginReq, framed('https://recipes.example/', 'https://paypa1-login.example/embed'))) as LoginReply).ui, 'none');
});

test('C4: protocol keeps frame only when it is exactly true', () => {
  assert.equal((parseContentRequest({ type: 'check-login', title: '', pageText: '', referrer: '', frame: true }) as { frame?: boolean }).frame, true);
  assert.equal('frame' in (parseContentRequest({ type: 'check-login', title: '', pageText: '', referrer: '', frame: 'yes' }) as object), false);
});

// ---------------------------------------------------------------- C5

test('C5: structure first: split address, picture alt text, and the frame really being that site', () => {
  // the content script joins a row split over spans into one text, and reads alt / aria-label / title
  assert.deepEqual(judgeDrawnWindow({ texts: ['https://acc', 'ounts.google.com', 'https://accounts.google.com/signin'], frameHost: 'kit.example', padlock: true }, 'reward.example'), { host: 'accounts.google.com', listed: true });
  assert.deepEqual(judgeDrawnWindow({ texts: ['Secure', 'login.microsoftonline.com'], frameHost: '', padlock: false }, 'reward.example'), { host: 'login.microsoftonline.com', listed: true });
  assert.equal(judgeDrawnWindow({ texts: ['🔒 https://accounts.google.com/o/oauth2'], frameHost: 'accounts.google.com', padlock: true }, 'reward.example'), null, 'genuine: the frame is the shown site');
  assert.equal(judgeDrawnWindow({ texts: ['https://accounts.google.co.uk/'], frameHost: '', padlock: false }, 'mail.google.co.uk'), null, 'same site under a country registry');
});

test('C5: an unlisted company address with a padlock over a frame of another site is a banner, never without the frame', () => {
  assert.deepEqual(judgeDrawnWindow({ texts: ['🔒', 'https://sso.acme-corp.example/login'], frameHost: 'kit-host.example', padlock: true }, 'invoice-share.example'), { host: 'sso.acme-corp.example', listed: false });
  assert.equal(judgeDrawnWindow({ texts: ['https://sso.acme-corp.example/login'], frameHost: '', padlock: true }, 'invoice-share.example'), null, 'no frame: a marketing mock-up');
  assert.equal(judgeDrawnWindow({ texts: ['https://sso.acme-corp.example/login'], frameHost: 'kit-host.example', padlock: false }, 'invoice-share.example'), null, 'no padlock');
  assert.equal(judgeDrawnWindow({ texts: ['Welcome back, Sam'], frameHost: 'kit-host.example', padlock: true }, 'invoice-share.example'), null);
});

test('C5: the service worker turns an unlisted address into a banner and re-checks the site with the engine', async () => {
  const h = harness();
  const banner = (await h.core.handleContent({ type: 'check-window', shown: 'sso.acme-corp.example', listed: false }, from('https://invoice-share.example/doc'))) as WindowReply;
  assert.equal(banner.ui, 'banner');
  assert.equal(parseModel(banner.model)?.layout, 'banner');
  const listed = (await h.core.handleContent({ type: 'check-window', shown: 'accounts.google.com', listed: true }, from('https://invoice-share.example/doc'))) as WindowReply;
  assert.equal(listed.ui, 'modal');
  assert.equal(((await h.core.handleContent({ type: 'check-window', shown: 'sso.acme-corp.example', listed: false }, from('https://www.acme-corp.example/'))) as WindowReply).ui, 'none');
  assert.equal(((await h.core.handleContent({ type: 'check-window', shown: 'sso.acme-corp.example' }, from('https://invoice-share.example/'))) as WindowReply).ui, 'none', 'older content scripts: listed hosts only');
});

// ---------------------------------------------------------------- C7

const SCARE = 'Windows Security Alert. Your computer is infected with a virus and has been locked. Do not restart or shut down your computer. Download the repair tool now to fix it.';

test('C7: a scare page without a number is checked once the page holds the screen or keyboard', () => {
  assert.equal(hasScareHint(SCARE), false);
  assert.equal(hasScareHint(SCARE, true), true);
  assert.equal(decideSupportScam('medium', false, true, true), 'interstitial');
  assert.equal(decideSupportScam('medium', false, false, true), 'none', 'not trapped: quiet');
  assert.equal(decideSupportScam('high', true, false), 'banner');
});

test('C7: trapped scare page without a number gets the full-page warning; a full-screen game does not', async () => {
  const h = harness();
  const r = (await h.core.handleContent({ type: 'check-support', pageText: SCARE, trapped: true, keys: true }, from('https://pc-alert.example/'))) as SupportReply;
  assert.equal(r.ui, 'interstitial');
  const game = (await h.core.handleContent({ type: 'check-support', pageText: 'SCORE 1200 LEVEL 3 Door locked: find the key. Press Esc to pause.', trapped: true }, from('https://arcade.example/'))) as SupportReply;
  assert.equal(game.ui, 'none');
  const article = (await h.core.handleContent({ type: 'check-support', pageText: SCARE, trapped: false }, from('https://news.example/'))) as SupportReply;
  assert.equal(article.ui, 'none');
});

test('C7: the tab is muted while the warning shows and unmuted on continue, only if SafetyCatch muted it', async () => {
  const calls: Array<[number, boolean]> = [];
  let muted = false;
  const h = harness({
    setMuted: async (tabId, m) => {
      calls.push([tabId, m]);
      const was = muted;
      muted = m;
      return was;
    },
  });
  assert.deepEqual(await h.core.handleContent({ type: 'mute', on: true }, from('https://pc-alert.example/')), { ok: true });
  assert.deepEqual(await h.core.handleContent({ type: 'mute', on: false }, from('https://pc-alert.example/')), { ok: true });
  assert.deepEqual(calls, [
    [1, true],
    [1, false],
  ]);
  // the person had muted the tab themselves: it stays muted
  muted = true;
  calls.length = 0;
  await h.core.handleContent({ type: 'mute', on: true }, from('https://pc-alert.example/'));
  assert.deepEqual(await h.core.handleContent({ type: 'mute', on: false }, from('https://pc-alert.example/')), { ok: false });
  assert.equal(muted, true);
  // sub-frames cannot mute
  assert.deepEqual(await h.core.handleContent({ type: 'mute', on: true }, from('https://pc-alert.example/', 1, 3)), { ok: false });
  assert.equal(parseContentRequest({ type: 'mute', on: 'yes' }), null);
});

test('C7: "leave" and moving on to another site give the sound back; a reload of the scare page does not', async () => {
  let muted = false;
  const h = harness({
    setMuted: async (_tabId, m) => {
      const was = muted;
      muted = m;
      return was;
    },
  });
  await h.core.handleContent({ type: 'mute', on: true }, from('https://pc-alert.example/'));
  await h.core.handleContent({ type: 'leave' }, from('https://pc-alert.example/'));
  assert.equal(muted, false);
  await h.core.handleContent({ type: 'mute', on: true }, from('https://www.pc-alert.example/'));
  await h.core.navCommitted(1, 'https://pc-alert.example/again', 'reload', []);
  await h.core.idle();
  assert.equal(muted, true, 'same site: still muted');
  await h.core.navCommitted(1, 'https://news.example/', 'typed', []);
  await h.core.idle();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(muted, false, 'another site: sound back');
});

// ---------------------------------------------------------------- C8

const LOOPBACK_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1.apps.googleusercontent.com&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A9000&scope=email';

test('C8: loopback redirect recognised in query and fragment; https redirects are not', () => {
  assert.equal(hasLoopbackRedirect(LOOPBACK_AUTH), true);
  assert.equal(hasLoopbackRedirect('https://login.example/authorize#redirect_uri=http%3A%2F%2Flocalhost%3A8400%2F'), true);
  assert.equal(hasLoopbackRedirect('https://login.example/authorize?redirect_uri=https%3A%2F%2Fapp.example%2Fcb'), false);
  assert.equal(hasLoopbackRedirect('not a url'), false);
});

test('C8: an approval page that sends its result to this computer, reached from a website, gets the full-page warning', async () => {
  const h = harness();
  const linked = (await h.core.handleContent({ type: 'check-auth', referrer: 'https://free-tools.example/setup' }, from(LOOPBACK_AUTH))) as AuthReply;
  assert.equal(linked.ui, 'interstitial');
  assert.ok(JSON.stringify(linked.model).includes('free-tools.example'));
  // opened by a local tool: first page of a new tab, no referrer
  const local = (await harness().core.handleContent({ type: 'check-auth', referrer: '' }, from(LOOPBACK_AUTH, 2))) as AuthReply;
  assert.notEqual(local.ui, 'interstitial');
});

test('C8: a sign-in address with a code inside a sentence is found; an ordinary link is not', async () => {
  const code = `http://localhost:8400/?code=${'0.AXkA-made-up-'.repeat(2)}xyz&state=1`;
  assert.equal(findSignInCodeLink(`here it is: ${code}`), code);
  assert.equal(findSignInCodeLink(`(${code}).`), code);
  assert.equal(findSignInCodeLink('see https://docs.example/guide?code=abcdefghij for details'), null);
  const h = harness();
  const held = (await h.core.handleContent({ type: 'check-code-paste', text: `here it is: ${code}` }, from('https://free-tools.example/finish'))) as CodePasteReply;
  assert.equal(held.action, 'prompt');
  const plain = (await h.core.handleContent({ type: 'check-code-paste', text: 'my notes are at https://docs.example/page ok' }, from('https://free-tools.example/finish'))) as CodePasteReply;
  assert.equal(plain.action, 'allow');
});

// ---------------------------------------------------------------- C11

const base = { focused: true, now: 100_000, lastFocus: 0, lastBlur: 0, lastMenu: 0, lastPageOpen: 0 };

test('C11: a short trip into a window the page just opened is the page\'s own write', () => {
  // the page opened a window at 98.0 s, focus left at 98.1 s and came back at 99.6 s; the change is reported at 100 s
  assert.equal(changedElsewhere({ ...base, lastPageOpen: 98_000, lastBlur: 98_100, lastFocus: 99_600 }), false);
  // still away (not focused) a moment after the page opened its window
  assert.equal(changedElsewhere({ ...base, focused: false, lastPageOpen: 99_000, lastBlur: 99_050, lastFocus: 50_000 }), false);
});

test('C11: the person copying in another tab or program stays "elsewhere"', () => {
  // away for 5 s with no window opened by the page
  assert.equal(changedElsewhere({ ...base, lastBlur: 94_000, lastFocus: 99_500 }), true);
  // the page opened a window long ago; the person left for 2 s
  assert.equal(changedElsewhere({ ...base, lastPageOpen: 10_000, lastBlur: 97_000, lastFocus: 99_500 }), true);
  // a long trip into the page's window
  assert.equal(changedElsewhere({ ...base, lastPageOpen: 90_000, lastBlur: 90_100, lastFocus: 90_100 + POPUP_TRIP_MS + 6000 + 3000 }), true);
  // the browser's own menu
  assert.equal(changedElsewhere({ ...base, lastMenu: 95_000, lastPageOpen: 98_000, lastBlur: 98_100, lastFocus: 99_600 }), true);
  // focused all along, nothing special: the page's doing
  assert.equal(changedElsewhere({ ...base, lastFocus: 10_000 }), false);
});

test('C11: the window.open report is a known channel message', () => {
  assert.deepEqual(decodeUp(encodeUp('o', 0, '')), { kind: 'o', id: 0, text: '' });
});
