// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// 0.4.0: two sign-in tricks that need no malware and pass two-factor checks.
// - "Browser in the browser": a fake sign-in pop-up drawn inside the page.
// - "ConsentFix": a page asks you to paste back the address your browser showed after signing in.
// The addresses and codes below are made up for the tests.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeWindowHost, isSignInHost } from '../src/shared/drawn-window.ts';
import { HISTORY_KEY, type HistoryEntry } from '../src/shared/history.ts';
import { parseModel, type WarningModel } from '../src/shared/model.ts';
import { parseContentRequest, type CodePasteReply, type WindowReply } from '../src/shared/protocol.ts';
import { isLoopbackHost, isSignInCodeLink } from '../src/shared/signin-code.ts';
import { from, harness } from './helpers.ts';

const model = (raw: unknown): WarningModel => {
  const m = parseModel(raw);
  assert.ok(m);
  return m;
};

// ---------------------------------------------------------------- ConsentFix

const CODE_LINKS = [
  'http://localhost:8400/?code=0.AXwAexample-code-1234567890&state=abc&session_state=def',
  'http://localhost:53110/?code=M.C507_BAY.2.U.example1234',
  'http://127.0.0.1:49152/callback?state=xyz&code=4/0AeanS0example0123456789',
  '  http://[::1]:8080/auth?code=abcdefghijklmnop  ',
  'https://login.microsoftonline.com/common/oauth2/nativeclient?code=0.AAAAexample123456789',
  'http://localhost/#access_token=eyJexample.token.value&token_type=Bearer',
  // 0.8: VS Code redirect pages that show the code (Volexity, April 2025)
  'https://insiders.vscode.dev/redirect?state=abc&code=1.AXwAexample-code-1234567890',
  'https://vscode-redirect.azurewebsites.net/?state=abc&code=0.AXwAexample-code-1234567890',
];

const NOT_CODE_LINKS = [
  'http://localhost:3000/',
  'http://localhost:3000/?page=2',
  'https://example.com/callback?code=abcdefghijklmnop',
  'https://login.microsoftonline.com/common/oauth2/authorize?client_id=04b07795',
  'http://localhost:8080/?code=12',
  'Open http://localhost:8400/?code=0.AXwAexample-code-1234567890 now',
  'curl http://localhost:8400/?code=0.AXwAexample-code-1234567890',
  'http://localhost.example.com/?code=abcdefghijklmnop',
  'https://insiders.vscode.dev/redirect?state=abc',
  'https://vscode.dev.example.com/redirect?code=abcdefghijklmnop',
];

test('ConsentFix: a sign-in address with a code for a local app is recognised', () => {
  for (const t of CODE_LINKS) assert.equal(isSignInCodeLink(t), true, t);
});

test('ConsentFix: other localhost addresses, other sites and longer text are not', () => {
  for (const t of NOT_CODE_LINKS) assert.equal(isSignInCodeLink(t), false, t);
});

test('loopback hosts', () => {
  for (const h of ['localhost', 'LOCALHOST', 'app.localhost', '127.0.0.1', '127.12.0.9', '[::1]']) assert.equal(isLoopbackHost(h), true, h);
  for (const h of ['localhost.example.com', '128.0.0.1', 'example.com', '10.0.0.1']) assert.equal(isLoopbackHost(h), false, h);
});

test('protocol: check-code-paste carries the text, clipped', () => {
  assert.deepEqual(parseContentRequest({ type: 'check-code-paste', text: 'x', extra: 1 }), { type: 'check-code-paste', text: 'x' });
  assert.equal(parseContentRequest({ type: 'check-code-paste' }), null);
  const long = parseContentRequest({ type: 'check-code-paste', text: 'a'.repeat(20_000) });
  assert.ok(long && long.type === 'check-code-paste' && long.text.length <= 9000);
});

test('background: pasting a code address into a website asks first, in plain words, and is recorded', async () => {
  const h = harness();
  const reply = (await h.core.handleContent({ type: 'check-code-paste', text: CODE_LINKS[0] as string }, from('https://free-tools.example/fix'))) as CodePasteReply;
  assert.equal(reply.action, 'prompt');
  const m = model(reply.model);
  assert.equal(m.module, 'authFlow');
  assert.equal(m.layout, 'dialog');
  assert.equal(m.title, 'Do not paste this sign-in address');
  assert.ok(m.lead[0]?.includes('free-tools.example'));
  assert.ok(m.lead.some((l) => l.includes('ConsentFix')));
  assert.deepEqual(m.buttons.map((b) => [b.id, b.style]), [
    ['cancel', 'primary'],
    ['anyway', 'hold'],
  ]);
  await h.core.idle();
  const entries = (h.local.data[HISTORY_KEY] ?? []) as HistoryEntry[];
  assert.ok(entries.some((e) => e.m === 'authFlow'));
});

test('background: a localhost page, other text, a trusted site or a switched-off protection let the paste through', async () => {
  const h = harness();
  const allow = async (text: string, sender = from('https://free-tools.example/')): Promise<void> =>
    assert.deepEqual(await h.core.handleContent({ type: 'check-code-paste', text }, sender), { action: 'allow' }, text);
  await allow(CODE_LINKS[0] as string, from('http://localhost:3000/'));
  await allow('https://example.com/callback?code=abcdefghijklmnop');
  await allow('hello');
  await h.core.handlePage({ type: 'add-trust', pattern: 'free-tools.example', duration: 'hour', scope: 'all' });
  await allow(CODE_LINKS[0] as string);
  const off = harness();
  await off.core.handlePage({ type: 'set-module', module: 'authFlow', enabled: false });
  assert.deepEqual(await off.core.handleContent({ type: 'check-code-paste', text: CODE_LINKS[0] as string }, from('https://free-tools.example/')), { action: 'allow' });
});

// ---------------------------------------------------------------- browser in the browser

test('drawn window: an address-only text of a sign-in site on another site', () => {
  assert.equal(fakeWindowHost(['Sign in', '🔒 https://accounts.google.com/signin/v2/identifier?flowName=GlifWebSignIn'], 'game-giveaway.example'), 'accounts.google.com');
  assert.equal(fakeWindowHost(['login.microsoftonline.com/common/oauth2/v2.0/authorize'], 'shared-docs.example'), 'login.microsoftonline.com');
  assert.equal(fakeWindowHost(['https://www.facebook.com/login.php'], 'video.example'), 'facebook.com');
  assert.equal(fakeWindowHost(['https://steamcommunity.com/openid/login'], 'skins-trade.example'), 'steamcommunity.com');
});

test('drawn window: the real site, its own subdomains, sentences and other addresses are not', () => {
  assert.equal(fakeWindowHost(['https://accounts.google.com/signin'], 'accounts.google.com'), null);
  assert.equal(fakeWindowHost(['https://accounts.google.com/signin'], 'mail.google.com'), null);
  assert.equal(fakeWindowHost(['https://github.com/login'], 'gist.github.com'), null);
  assert.equal(fakeWindowHost(['Continue to https://accounts.google.com to sign in'], 'example.com'), null);
  assert.equal(fakeWindowHost(['Sign in with Google', 'Sign in with Microsoft'], 'example.com'), null);
  assert.equal(fakeWindowHost(['https://example.com/login', 'https://accounts.google.com.evil.example/'], 'example.com'), null);
  assert.equal(fakeWindowHost([], 'example.com'), null);
  assert.equal(isSignInHost('WWW.PayPal.com'), true);
  assert.equal(isSignInHost('paypal.com.example'), false);
});

test('protocol: check-window carries the shown text only', () => {
  assert.deepEqual(parseContentRequest({ type: 'check-window', shown: 'https://accounts.google.com/', pageText: 'x' }), { type: 'check-window', shown: 'https://accounts.google.com/' });
  assert.equal(parseContentRequest({ type: 'check-window' }), null);
});

test('background: a drawn sign-in window gets a full-page warning that names both sites', async () => {
  const h = harness();
  const reply = (await h.core.handleContent({ type: 'check-window', shown: 'https://accounts.google.com/signin' }, from('https://game-giveaway.example/'))) as WindowReply;
  assert.equal(reply.ui, 'modal');
  const m = model(reply.model);
  assert.equal(m.module, 'lookalike');
  assert.equal(m.layout, 'page');
  assert.equal(m.title, 'This sign-in window is fake');
  assert.ok(m.lead[0]?.includes('game-giveaway.example') && m.lead[0]?.includes('accounts.google.com'));
  assert.ok(m.sections.some((s) => s.items.some((i) => i.includes('dragged outside the browser'))));
  await h.core.idle();
  const entries = (h.local.data[HISTORY_KEY] ?? []) as HistoryEntry[];
  assert.ok(entries.some((e) => e.m === 'lookalike'));
});

test('background: the real site, a frame, an unknown address, a trusted site or a switched-off protection get nothing', async () => {
  const h = harness();
  const none = async (shown: string, sender = from('https://game-giveaway.example/')): Promise<void> =>
    assert.deepEqual(await h.core.handleContent({ type: 'check-window', shown }, sender), { ui: 'none' }, shown);
  await none('https://accounts.google.com/signin', from('https://accounts.google.com/'));
  await none('https://accounts.google.com/signin', from('https://game-giveaway.example/', 1, 3));
  await none('https://example.com/login');
  await h.core.handlePage({ type: 'add-trust', pattern: 'game-giveaway.example', duration: 'hour', scope: 'all' });
  await none('https://accounts.google.com/signin');
  const off = harness();
  await off.core.handlePage({ type: 'set-module', module: 'lookalike', enabled: false });
  assert.deepEqual(await off.core.handleContent({ type: 'check-window', shown: 'https://accounts.google.com/' }, from('https://game-giveaway.example/')), { ui: 'none' });
});
