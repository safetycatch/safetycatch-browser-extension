// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// Pages that ask for a security code that will reach someone else (0.5.0): the cheap text and field
// checks, the decision, the message from the content script and the background's answer with the
// real engine (rules page.code-relay.*, engine 0.1.25). All sites are made up (.example).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeRelayOf, hasCodeRelayHint, isCodeField, type FieldInfo } from '../src/shared/code-relay.ts';
import { decideCodeRelay } from '../src/shared/decisions.ts';
import { HISTORY_KEY, type HistoryEntry } from '../src/shared/history.ts';
import { parseModel, type WarningModel } from '../src/shared/model.ts';
import { parseContentRequest, type CodeRelayReply } from '../src/shared/protocol.ts';
import { SETTINGS_KEY } from '../src/shared/settings.ts';
import { from, harness } from './helpers.ts';

/** A fake "verify to view the photo" page that shows a code to type into WhatsApp ("GhostPairing"). */
const LINK_PAGE = 'Someone shared a photo of you! To view this photo, verify you are a real person. Open WhatsApp, go to Linked devices and tap Link a device. Enter the code shown below in your WhatsApp: K7QX-9M2D';
/** A fake toll page that wants the code the bank sent (adds the card to a phone wallet). */
const BANK_PAGE = 'Unpaid toll notice. Pay your outstanding toll of 4.15 to avoid a fine. Card number. Expiry date. CVV. We will verify the card. Enter the code sent to your phone by your bank.';
/** One sentence that asks for a code "to close the case", without the rest of a support story. */
const CASE_CLUE = 'Support case 48213. Our agent will help you. Enter the code we sent you to close this case.';
/** WhatsApp's own linking page shows a code too. */
const WHATSAPP_WEB = 'Enter code on phone. Open WhatsApp on your phone. Tap Menu, then Linked devices, then Link a device. Enter the code in your WhatsApp: K7QX-9M2D. Link with phone number instead';

const field = (over: Partial<FieldInfo>): FieldInfo => ({ tag: 'input', type: 'text', autocomplete: '', name: '', id: '', placeholder: '', label: '', inputMode: '', maxLength: -1, ...over });

const model = (raw: unknown): WarningModel => {
  const m = parseModel(raw);
  assert.ok(m);
  return m;
};

test('hint: a code word together with a chat app, a bank or a case', () => {
  for (const text of [LINK_PAGE, BANK_PAGE, CASE_CLUE, 'Introduce el código en tu WhatsApp', 'Masukkan kode di WhatsApp', 'أدخل الرمز في واتساب', 'बैंक द्वारा भेजा गया कोड']) assert.equal(hasCodeRelayHint(text.toLowerCase()), true, text);
  for (const text of ['Enter the code we sent to your phone to sign in.', 'Open WhatsApp and say hello.', 'Our bank has branches in every city.', 'Source code on GitHub.', '']) assert.equal(hasCodeRelayHint(text.toLowerCase()), false, text);
});

test('code field: one-time-code fields are recognised; card, postal and promo codes are not', () => {
  assert.equal(isCodeField(field({ autocomplete: 'one-time-code' })), true);
  assert.equal(isCodeField(field({ name: 'otp' })), true);
  assert.equal(isCodeField(field({ id: 'verification_code', type: 'tel' })), true);
  assert.equal(isCodeField(field({ placeholder: 'Enter code' })), true);
  assert.equal(isCodeField(field({ label: 'Código de verificación' })), true);
  assert.equal(isCodeField(field({ inputMode: 'numeric', maxLength: 1, label: 'Digit 1' })), true);
  assert.equal(isCodeField(field({ autocomplete: 'cc-csc', name: 'code' })), false);
  assert.equal(isCodeField(field({ label: 'Card security code (CVV)' })), false);
  assert.equal(isCodeField(field({ name: 'postcode' })), false);
  assert.equal(isCodeField(field({ placeholder: 'Promo code' })), false);
  assert.equal(isCodeField(field({ type: 'email', name: 'code' })), false);
  assert.equal(isCodeField(field({ tag: 'textarea', name: 'code' })), false);
  assert.equal(isCodeField(field({ name: 'username' })), false);
});

test('story: a combination counts before a single sentence', () => {
  assert.deepEqual(codeRelayOf(['page.combo.code-relay-link', 'page.code-relay.link-code']), { kind: 'link', combo: true });
  assert.deepEqual(codeRelayOf(['page.combo.code-relay-phone']), { kind: 'link', combo: true });
  assert.deepEqual(codeRelayOf(['page.combo.code-relay-bank']), { kind: 'bank', combo: true });
  assert.deepEqual(codeRelayOf(['page.code-relay.case-code']), { kind: 'case', combo: false });
  assert.equal(codeRelayOf(['page.combo.support-scam', 'page.code-relay.link-steps']), null);
});

test('decision: full page for the whole story at high, banner for one sentence, nothing otherwise', () => {
  assert.equal(decideCodeRelay('high', 'combo'), 'page');
  assert.equal(decideCodeRelay('critical', 'combo'), 'page');
  assert.equal(decideCodeRelay('medium', 'combo'), 'banner');
  assert.equal(decideCodeRelay('medium', 'clue'), 'banner');
  assert.equal(decideCodeRelay('high', 'clue'), 'banner');
  assert.equal(decideCodeRelay('low', 'clue'), 'none');
  assert.equal(decideCodeRelay('unknown', 'combo'), 'none');
  assert.equal(decideCodeRelay('high', 'none'), 'none');
});

test('protocol: check-code-relay carries page text only, clipped; the "code" ack scope is accepted', () => {
  assert.deepEqual(parseContentRequest({ type: 'check-code-relay', pageText: 'Enter the code', extra: 1 }), { type: 'check-code-relay', pageText: 'Enter the code' });
  assert.equal(parseContentRequest({ type: 'check-code-relay' }), null);
  const long = parseContentRequest({ type: 'check-code-relay', pageText: 'a'.repeat(50_000) });
  assert.ok(long && long.type === 'check-code-relay' && long.pageText.length <= 20_000);
  assert.deepEqual(parseContentRequest({ type: 'ack', scope: 'code' }), { type: 'ack', scope: 'code' });
  assert.equal(parseContentRequest({ type: 'ack', scope: 'other' }), null);
});

test('background: a "verify to view" page with a WhatsApp code gets the full-page warning, and it is recorded', async () => {
  const h = harness();
  const reply = (await h.core.handleContent({ type: 'check-code-relay', pageText: LINK_PAGE }, from('https://photo-share.example/p/91'))) as CodeRelayReply;
  assert.equal(reply.ui, 'page');
  const m = model(reply.model);
  assert.equal(m.module, 'codeRelay');
  assert.equal(m.kind, 'code-relay');
  assert.equal(m.layout, 'page');
  assert.equal(m.level, 'high');
  assert.equal(m.title, 'Do not type this code into WhatsApp or Telegram');
  assert.ok(m.sections.some((s) => s.items.some((i) => i.includes('Linked devices'))));
  assert.deepEqual(m.buttons.map((b) => b.id), ['leave', 'continue']);
  assert.ok(m.friction);
  assert.ok(m.ruleIds.includes('page.combo.code-relay-link'));
  await h.core.idle();
  const entries = (h.local.data[HISTORY_KEY] ?? []) as HistoryEntry[];
  assert.ok(entries.some((e) => e.m === 'codeRelay'));
});

test('background: a toll page that wants the bank\'s code gets the bank wording', async () => {
  const h = harness();
  const reply = (await h.core.handleContent({ type: 'check-code-relay', pageText: BANK_PAGE }, from('https://toll-pay.example/'))) as CodeRelayReply;
  assert.equal(reply.ui, 'page');
  const m = model(reply.model);
  assert.equal(m.title, 'Do not type the code your bank sent');
  assert.ok(m.sections.some((s) => s.items.some((i) => i.includes('Apple Pay'))));
});

test('background: one sentence that asks for a code to close a case gets a banner', async () => {
  const h = harness();
  const reply = (await h.core.handleContent({ type: 'check-code-relay', pageText: CASE_CLUE }, from('https://help-desk.example/'))) as CodeRelayReply;
  assert.equal(reply.ui, 'banner');
  const m = model(reply.model);
  assert.equal(m.kind, 'code-relay-banner');
  assert.equal(m.layout, 'banner');
  assert.equal(m.title, 'No one closes a case with a code');
  assert.deepEqual(m.buttons.map((b) => b.id), ['ok']);
});

test('background: after "continue" the same site gets a banner instead of the full page', async () => {
  const h = harness();
  const sender = from('https://photo-share.example/p/91');
  await h.core.handleContent({ type: 'ack', scope: 'code' }, sender);
  const reply = (await h.core.handleContent({ type: 'check-code-relay', pageText: LINK_PAGE }, sender)) as CodeRelayReply;
  assert.equal(reply.ui, 'banner');
});

test('background: WhatsApp\'s own site, honest pages, frames, trusted sites and a switched-off protection get nothing', async () => {
  const h = harness();
  const none = async (pageText: string, sender = from('https://photo-share.example/')): Promise<void> => assert.deepEqual(await h.core.handleContent({ type: 'check-code-relay', pageText }, sender), { ui: 'none' }, pageText);
  await none(WHATSAPP_WEB, from('https://web.whatsapp.com/'));
  await none('How to link WhatsApp to a computer: open WhatsApp, go to Linked devices, tap Link a device and scan the QR code.', from('https://news.example/'));
  await none('Enter the 6-digit code we sent to your phone to sign in. Your bank may ask you to confirm the payment in its app.', from('https://shop.example/'));
  await none(LINK_PAGE, from('https://photo-share.example/', 1, 4));
  await none(LINK_PAGE, from('chrome://newtab/'));
  await h.core.handlePage({ type: 'add-trust', pattern: 'photo-share.example', duration: 'hour', scope: 'all' });
  await none(LINK_PAGE);
  const off = harness();
  await off.core.handlePage({ type: 'set-module', module: 'codeRelay', enabled: false });
  assert.deepEqual(await off.core.handleContent({ type: 'check-code-relay', pageText: LINK_PAGE }, from('https://photo-share.example/')), { ui: 'none' });
});

test('background: the warning is written in the chosen language', async () => {
  const h = harness({}, { [SETTINGS_KEY]: { language: 'es' } });
  const reply = (await h.core.handleContent({ type: 'check-code-relay', pageText: LINK_PAGE }, from('https://photo-share.example/p/91'))) as CodeRelayReply;
  const m = model(reply.model);
  assert.equal(m.lang, 'es');
  assert.equal(m.title, 'No escribas este código en WhatsApp ni en Telegram');
});

// 0.5.1 with engine 0.1.26: a card form then a code on a toll page that never names the bank, and the code a chat app sent.
const CARD_OTP_PAGE = 'Unpaid toll balance: $6.99.\nCard number\nExpiry date\nCVV\nWe have sent a verification code to your phone number ending in 4821. Enter the 6-digit code to confirm the payment.';
const TELEGRAM_VOTE = 'Vote Verification System. Vote for Adeline in the contest. Enter the login code you received in Telegram.';

test('hint: a toll or parcel page that never says "bank" is still read', () => {
  assert.equal(hasCodeRelayHint(CARD_OTP_PAGE.toLowerCase()), true);
  assert.equal(hasCodeRelayHint('Paquete retenido. Introduce el código.'.toLowerCase()), true);
});

test('story: the new engine rules map to the bank and app wording', () => {
  assert.deepEqual(codeRelayOf(['page.combo.code-relay-card-otp']), { kind: 'bank', combo: true });
  assert.deepEqual(codeRelayOf(['page.combo.code-relay-app', 'page.code-relay.app-code']), { kind: 'app', combo: true });
  assert.deepEqual(codeRelayOf(['page.code-relay.app-code']), { kind: 'app', combo: false });
});

test('background: a toll page with a card form and then a code gets the bank warning', async () => {
  const h = harness();
  const reply = (await h.core.handleContent({ type: 'check-code-relay', pageText: CARD_OTP_PAGE }, from('https://toll-pay.example/'))) as CodeRelayReply;
  assert.equal(reply.ui, 'page');
  const m = model(reply.model);
  assert.equal(m.title, 'Do not type the code your bank sent');
  assert.ok(m.ruleIds.includes('page.combo.code-relay-card-otp'));
});

test('background: a fake vote page that wants the Telegram login code gets the app warning', async () => {
  const h = harness();
  const reply = (await h.core.handleContent({ type: 'check-code-relay', pageText: TELEGRAM_VOTE }, from('https://vote-now.example/'))) as CodeRelayReply;
  assert.equal(reply.ui, 'page');
  const m = model(reply.model);
  assert.equal(m.title, 'Do not type your WhatsApp or Telegram code here');
  assert.ok(m.sections.some((s) => s.items.some((i) => i.includes('Devices'))));
  const es = harness({}, { [SETTINGS_KEY]: { language: 'es' } });
  const translated = model(((await es.core.handleContent({ type: 'check-code-relay', pageText: TELEGRAM_VOTE }, from('https://vote-now.example/'))) as CodeRelayReply).model);
  assert.equal(translated.title, 'No escribas aquí tu código de WhatsApp o Telegram');
});

test('background: Telegram Web itself and an ordinary checkout with a sign-in code get nothing', async () => {
  const h = harness();
  const none = async (pageText: string, url: string): Promise<void> => assert.deepEqual(await h.core.handleContent({ type: 'check-code-relay', pageText }, from(url)), { ui: 'none' }, pageText);
  await none('Log in by phone number. Enter the code Telegram sent you.', 'https://web.telegram.org/a/');
  await none('Checkout. Delivery charge $4.99. Card number. Expiry date. Enter the verification code we sent to your phone to sign in.', 'https://shop.example/');
  await none('Checkout. Delivery charge Rs 40. Card number. Expiry date. Enter the OTP sent by HDFC Bank to your mobile number ending 1234.', 'https://shop.example/');
});
