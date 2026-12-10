// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// Family safety (someone to ask, no "continue anyway") and settings fixed by
// browser policy (chrome.storage.managed).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseModel, type WarningModel } from '../src/shared/model.ts';
import { parsePageRequest, type CodeRelayReply } from '../src/shared/protocol.ts';
import { applyManaged, defaultSettings, keepLocked, parseManaged, sanitizeHelper, sanitizeSettings, SETTINGS_KEY, type Settings } from '../src/shared/settings.ts';
import type { StateReply } from '../src/background/core.ts';
import { from, harness } from './helpers.ts';

const LINK_PAGE = 'Someone shared a photo of you! To view this photo, verify you are a real person. Open WhatsApp, go to Linked devices and tap Link a device. Enter the code shown below in your WhatsApp: K7QX-9M2D';

const model = (raw: unknown): WarningModel => {
  const m = parseModel(raw);
  assert.ok(m, 'reply carries a valid warning model');
  return m;
};

async function codeWarning(h: ReturnType<typeof harness>): Promise<WarningModel> {
  const reply = (await h.core.handleContent({ type: 'check-code-relay', pageText: LINK_PAGE }, from('https://photo-share.example/p/91'))) as CodeRelayReply;
  assert.equal(reply.ui, 'page');
  return model(reply.model);
}

test('helper name: one plain line, no hidden or direction-changing characters, capped', () => {
  assert.equal(sanitizeHelper('  Sam\n(07700  900123) '), 'Sam (07700 900123)');
  assert.equal(sanitizeHelper('Sa‮m​'), 'Sa m');
  assert.equal(sanitizeHelper('x'.repeat(500)).length, 60);
  assert.equal(sanitizeHelper(42), '');
  const s = sanitizeSettings({ helper: 'Mum', strict: 'yes' }, 0);
  assert.equal(s.helper, 'Mum');
  assert.equal(s.strict, false, 'only a real true switches strict on');
  assert.deepEqual({ helper: defaultSettings().helper, strict: defaultSettings().strict }, { helper: '', strict: false });
});

test('policy: known keys of the right type are read, the rest is ignored', () => {
  assert.deepEqual(parseManaged({ helper: 'IT desk, ext. 2000', strict: true, modules: { pasteGuard: true, codeRelay: false, nope: true, lookalike: 'on' }, other: 1 }), {
    helper: 'IT desk, ext. 2000',
    strict: true,
    modules: { pasteGuard: true, codeRelay: false },
  });
  assert.deepEqual(parseManaged(null), {});
  assert.deepEqual(parseManaged([1, 2]), {});
  assert.deepEqual(parseManaged({ strict: 'true', modules: [] }), {});
});

test('policy: overrides the person\'s choices and says which ones it fixed', () => {
  const own: Settings = { ...defaultSettings(), helper: 'Mum', strict: false };
  own.modules.pasteGuard = false;
  const { settings, locked } = applyManaged(own, { strict: true, modules: { pasteGuard: true } });
  assert.equal(settings.strict, true);
  assert.equal(settings.modules.pasteGuard, true);
  assert.equal(settings.helper, 'Mum', 'not fixed by the policy');
  assert.deepEqual(locked, ['strict', 'modules.pasteGuard']);
  assert.equal(own.modules.pasteGuard, false, 'the stored settings object is not changed');
  const saved = keepLocked(settings, own, locked);
  assert.equal(saved.strict, false);
  assert.equal(saved.modules.pasteGuard, false);
});

test('no helper and not strict: warnings are unchanged', async () => {
  const m = await codeWarning(harness());
  assert.equal(m.ask, undefined);
  assert.equal(m.strict, undefined);
  assert.ok(m.buttons.some((b) => b.style === 'hold'));
});

test('a helper set on the options page is named on the warning', async () => {
  const h = harness();
  assert.deepEqual(await h.core.handlePage({ type: 'set-family', helper: 'Sam (07700 900123)', strict: false }), { ok: true });
  const m = await codeWarning(h);
  assert.equal(m.ask, 'Not sure? Ask Sam (07700 900123) before you go on.');
  assert.equal(m.strict, undefined);
});

test('strict: the warning says there is no way on, and the model stays valid without the hold wording', async () => {
  const h = harness({}, { [SETTINGS_KEY]: { strict: true } });
  const m = await codeWarning(h);
  assert.match(m.strict ?? '', /no "continue anyway"/);
  const raw = { ...m, friction: undefined };
  assert.ok(parseModel(raw), 'a hold button without hold wording is accepted only because strict hides it');
  assert.equal(parseModel({ ...m, strict: undefined, friction: undefined }), null);
});

test('policy from the browser: wins over stored settings, is reported as locked, and never written to storage', async () => {
  const h = harness({ managed: async () => ({ helper: 'Family IT: Priya', strict: true, modules: { codeRelay: true } }) }, { [SETTINGS_KEY]: { helper: 'Mum', modules: { codeRelay: false } } });
  const state = (await h.core.handlePage({ type: 'get-state', url: 'https://example.com/' })) as StateReply;
  assert.equal(state.settings.helper, 'Family IT: Priya');
  assert.equal(state.settings.strict, true);
  assert.equal(state.settings.modules.codeRelay, true);
  assert.deepEqual(state.locked, ['helper', 'strict', 'modules.codeRelay']);
  const m = await codeWarning(h);
  assert.equal(m.ask, 'Not sure? Ask Family IT: Priya before you go on.');
  assert.ok(m.strict);
  // The options page saves what it showed; the stored values of fixed settings stay the person's own.
  await h.core.handlePage({ type: 'set-settings', settings: state.settings });
  await h.core.handlePage({ type: 'set-family', helper: 'Someone else', strict: false });
  await h.core.idle();
  const stored = (await h.local.get(SETTINGS_KEY)) as Settings;
  assert.equal(stored.helper, 'Mum');
  assert.equal(stored.strict, false);
  assert.equal(stored.modules.codeRelay, false);
});

test('a browser without a policy area, or one that fails, changes nothing', async () => {
  for (const managed of [async () => undefined, async () => Promise.reject(new Error('no policy'))]) {
    const h = harness({ managed });
    const state = (await h.core.handlePage({ type: 'get-state', url: 'https://example.com/' })) as StateReply;
    assert.deepEqual(state.locked, []);
    assert.equal((await codeWarning(h)).strict, undefined);
  }
});

test('protocol: set-family is validated', () => {
  assert.deepEqual(parsePageRequest({ type: 'set-family', helper: 'Sam', strict: true }), { type: 'set-family', helper: 'Sam', strict: true });
  assert.equal(parsePageRequest({ type: 'set-family', helper: 'Sam', strict: 'yes' }), null);
  assert.equal(parsePageRequest({ type: 'set-family', strict: true }), null);
  const long = parsePageRequest({ type: 'set-family', helper: 'x'.repeat(5000), strict: false });
  assert.ok(long?.type === 'set-family' && long.helper.length <= 300);
});
