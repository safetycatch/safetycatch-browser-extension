// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthReply, HandoutReply } from '../src/shared/protocol.ts';
import { parseContentRequest } from '../src/shared/protocol.ts';
import { parseModel } from '../src/shared/model.ts';
import { findDeviceAddress, isDeviceUrlCandidate } from '../src/shared/prefilter.ts';
import { HANDOUT_MS, addHandout, looksLikeUserCode, recentHandouts, sanitizeHandouts } from '../src/shared/user-code.ts';
import { from, harness } from './helpers.ts';

test('code shape: device sign-in codes are recognised, ordinary copied text is not', () => {
  for (const code of ['QWRT-7K2M', 'WDJB-MJHT', 'ABCD-1234', 'C8XGBT5FV', 'FJC3XQ9V', ' QWRT-7K2M\n', 'IMPORTANT']) assert.equal(looksLikeUserCode(code), true, code);
  for (const text of ['', 'hello', '1234-5678', '20261212', 'qwrt-7k2m', 'QWRT-7K2M now', 'ABC-DEF', 'ABCDEFGHIJ', 'QWRT_7K2M', 'https://a.example/QWRT-7K2M', 'X'.repeat(41)]) assert.equal(looksLikeUserCode(text), false, text);
  assert.equal(looksLikeUserCode(null), false);
});

test('handout marks: host and time only, newest first, gone after 15 minutes, never more than 20', () => {
  const t0 = 1_800_000_000_000;
  let marks = addHandout({}, 'Lure.Example', t0, true);
  marks = addHandout(marks, 'shop.example', t0 + 60_000, false);
  assert.deepEqual(marks, { 'shop.example': { t: t0 + 60_000, p: false }, 'lure.example': { t: t0, p: true } });
  assert.deepEqual(recentHandouts(marks, t0 + 61_000), [{ host: 'shop.example', pointed: false }, { host: 'lure.example', pointed: true }]);
  assert.deepEqual(recentHandouts(marks, t0 + HANDOUT_MS + 1), [{ host: 'shop.example', pointed: false }]);
  assert.deepEqual(recentHandouts(marks, t0 + HANDOUT_MS + 60_001), []);
  assert.equal(addHandout(marks, 'not a host', t0, true), marks);
  // a second copy on the same site does not forget that the site pointed at a device page
  assert.deepEqual(addHandout(marks, 'lure.example', t0 + 90_000, false)['lure.example'], { t: t0 + 90_000, p: true });
  let many = {};
  for (let i = 0; i < 40; i++) many = addHandout(many, `site${i}.example`, t0 + i, false);
  assert.equal(Object.keys(many).length, 20);
  assert.equal(recentHandouts(many, t0 + 100)[0]?.host, 'site39.example');
  assert.deepEqual(sanitizeHandouts({ 'a.example': 'x', 'b.example': { t: t0 + 5, p: true }, '<script>': { t: t0, p: true }, 'c.example': { t: t0 - 1, p: 'yes' }, 'd.example': t0 - 2 }, t0), { 'c.example': { t: t0 - 1, p: false } });
  assert.deepEqual(sanitizeHandouts(null, t0), {});
  assert.deepEqual(sanitizeHandouts([1, 2], t0), {});
});

test('device pages: the device-code endpoints alone, found in links and in plain text', () => {
  for (const url of ['https://microsoft.com/devicelogin', 'https://login.microsoftonline.com/common/oauth2/deviceauth', 'https://github.com/login/device', 'https://www.google.com/device']) assert.equal(isDeviceUrlCandidate(url), true, url);
  // app-approval pages are sign-in pages, but no code is typed there
  for (const url of ['https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=x', 'https://github.com/login/oauth/authorize', 'https://microsoft.com/deviceloginhelp', 'https://example.com/devicelogin']) assert.equal(isDeviceUrlCandidate(url), false, url);
  assert.equal(findDeviceAddress('Now go to microsoft.com/devicelogin and enter the code.'), 'https://microsoft.com/devicelogin');
  assert.equal(findDeviceAddress('Open https://github.com/login/device, then type the code.'), 'https://github.com/login/device');
  assert.equal(findDeviceAddress('Read more at example.com/devicelogin or microsoft.com/windows.'), '');
  assert.equal(findDeviceAddress('No address here. Version 2.0/beta is out.'), '');
  assert.equal(findDeviceAddress(undefined), '');
  // 0.10.1 (engine 0.1.29): the short Microsoft address that redirects to the device page
  for (const url of ['https://login.microsoft.com/device', 'https://login.microsoftonline.com/device']) assert.equal(isDeviceUrlCandidate(url), true, url);
  assert.equal(isDeviceUrlCandidate('https://login.microsoft.com/devices-help'), false);
  assert.equal(findDeviceAddress('Go to login.microsoft.com/device and type the code.'), 'https://login.microsoft.com/device');
});

test('protocol: a hand-out message carries the page it points at and nothing else', () => {
  assert.deepEqual(parseContentRequest({ type: 'code-handout', target: 'https://microsoft.com/devicelogin', code: 'QWRT-7K2M' }), { type: 'code-handout', target: 'https://microsoft.com/devicelogin' });
  assert.deepEqual(parseContentRequest({ type: 'code-handout' }), { type: 'code-handout', target: '' });
});

const DEVICE = 'https://microsoft.com/devicelogin';
const LURE = 'https://event-signup.example/confirm?seat=12';

test('device-code lure: a page that copies a code and points at a device page gets a banner', async () => {
  const h = harness();
  const r = (await h.core.handleContent({ type: 'code-handout', target: DEVICE }, from(LURE))) as HandoutReply;
  assert.equal(r.ui, 'banner');
  const m = parseModel(r.model);
  assert.ok(m);
  assert.equal(m.layout, 'banner');
  assert.equal(m.title, 'Be careful with the code this page gave you');
  assert.ok(m.sections[0]?.items[0]?.startsWith('Enter a code only if you just started signing in'));
  // what is remembered: the site's host name and a time, in memory-only storage
  assert.deepEqual(Object.keys(h.session.data['handouts'] as object), ['event-signup.example']);
  assert.equal(JSON.stringify(h.session.data).includes('seat'), false);
  await h.core.idle();
  assert.equal(JSON.stringify(h.local.data).includes('seat'), false);
});

test('device-code lure: a copied code with no device page in sight shows nothing', async () => {
  const h = harness();
  assert.deepEqual(await h.core.handleContent({ type: 'code-handout', target: '' }, from('https://shop.example/sale')), { ui: 'none' });
  // a page cannot make the banner appear by naming some other address
  assert.deepEqual(await h.core.handleContent({ type: 'code-handout', target: 'https://shop.example/checkout' }, from('https://shop.example/sale')), { ui: 'none' });
});

test("device-code lure: the provider's own pages may show a code beside their own link", async () => {
  const h = harness();
  assert.deepEqual(await h.core.handleContent({ type: 'code-handout', target: DEVICE }, from('https://learn.microsoft.com/en-us/entra/identity-platform/device-code')), { ui: 'none' });
  await h.core.navCommitted(1, DEVICE, 'typed', []);
  assert.equal(((await h.core.handleContent({ type: 'check-auth', referrer: '' }, from(DEVICE))) as AuthReply).ui, 'banner');
});

test('device-code lure: a copied code alone (a coupon has the same shape) changes nothing later', async () => {
  const h = harness();
  await h.core.handleContent({ type: 'code-handout', target: '' }, from('https://shop.example/sale', 4));
  await h.core.navCommitted(1, DEVICE, 'typed', []);
  assert.equal(((await h.core.handleContent({ type: 'check-auth', referrer: '' }, from(DEVICE))) as AuthReply).ui, 'banner');
});

test('device-code lure: a page that copied a code and then sent the person to the device page is named as the source of the code', async () => {
  const h = harness();
  await h.core.navCommitted(1, LURE, 'typed', []);
  await h.core.handleContent({ type: 'code-handout', target: '' }, from(LURE));
  await h.core.navCommitted(1, DEVICE, 'link', []);
  const r = (await h.core.handleContent({ type: 'check-auth', referrer: '' }, from(DEVICE))) as AuthReply;
  assert.equal(r.ui, 'interstitial');
  assert.ok(parseModel(r.model)?.lead.some((l) => l.startsWith('A page on event-signup.example gave you a code a moment ago.')));
});

test('device-code lure: the device page typed by hand after a hand-out gets the full-page warning and names the site', async () => {
  const h = harness();
  await h.core.handleContent({ type: 'code-handout', target: DEVICE }, from(LURE, 4));
  h.advance(3 * 60 * 1000);
  await h.core.navCommitted(1, DEVICE, 'typed', []);
  const r = (await h.core.handleContent({ type: 'check-auth', referrer: '' }, from(DEVICE))) as AuthReply;
  assert.equal(r.ui, 'interstitial');
  const m = parseModel(r.model);
  assert.ok(m);
  assert.ok(m.lead.some((l) => l.startsWith('A page on event-signup.example gave you a code a moment ago.')), m.lead.join(' | '));
  assert.equal(m.lead.some((l) => l.startsWith('You came here from')), false);
});

test('device-code lure: a hand-out is forgotten after 15 minutes', async () => {
  const h = harness();
  await h.core.handleContent({ type: 'code-handout', target: DEVICE }, from(LURE, 4));
  h.advance(16 * 60 * 1000);
  await h.core.navCommitted(1, DEVICE, 'typed', []);
  assert.equal(((await h.core.handleContent({ type: 'check-auth', referrer: '' }, from(DEVICE))) as AuthReply).ui, 'banner');
});

test('device-code lure: a site the person trusts leaves no mark', async () => {
  const h = harness();
  assert.deepEqual(await h.core.handlePage({ type: 'add-trust', pattern: 'event-signup.example', duration: 'hour', scope: 'all' }), { ok: true });
  assert.deepEqual(await h.core.handleContent({ type: 'code-handout', target: DEVICE }, from(LURE)), { ui: 'none' });
  assert.equal(h.session.data['handouts'], undefined);
});
