// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// 0.13.0 design steps: trust a site for one protection only (old entries keep meaning "all"), and a first-run page
// opened only on a fresh install.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { StateReply } from '../src/background/core.ts';
import { addTrust, findTrust, sanitizeTrustList } from '../src/shared/allowlist.ts';
import { showWelcome } from '../src/shared/first-run.ts';
import type { HistoryEntry } from '../src/shared/history.ts';
import { MODULE_IDS } from '../src/shared/modules.ts';
import type { ClipboardReply, LoginReply } from '../src/shared/protocol.ts';
import { SETTINGS_KEY } from '../src/shared/settings.ts';
import { defaultTrustScope, trustScopeText } from '../src/pages/status.ts';
import { clickFixSample, from, harness } from './helpers.ts';

const NOW = 1_800_000_000_000;
const PAGE = 'https://captcha-check.example/verify';
const clip = (text: string): never => ({ type: 'check-clipboard', text, pageText: '', source: 'programmatic', tampered: false }) as never;

test('an entry stored before 0.13.0 (no module list) still switches off every protection', () => {
  const list = sanitizeTrustList([{ pattern: 'old.example', addedAt: 1, expiresAt: null }], NOW);
  assert.equal(list[0]?.modules, undefined);
  for (const m of MODULE_IDS) assert.ok(findTrust('old.example', list, NOW, m), m);
});

test('a narrow entry covers only its protections; adding one more joins them; "all" replaces them', () => {
  let list = addTrust([], 'shop.example', NOW, null, ['lookalike']);
  assert.deepEqual(list[0]?.modules, ['lookalike']);
  assert.ok(findTrust('shop.example', list, NOW, 'lookalike'));
  assert.equal(findTrust('shop.example', list, NOW, 'pasteGuard'), undefined);
  assert.ok(findTrust('shop.example', list, NOW), 'any trust at all, for the popup status');
  list = addTrust(list, 'shop.example', NOW, null, ['downloads']);
  assert.deepEqual(list[0]?.modules, ['lookalike', 'downloads']);
  assert.equal(list.length, 1);
  list = addTrust(list, 'shop.example', NOW, null, null);
  assert.equal(list[0]?.modules, undefined);
  assert.ok(findTrust('shop.example', list, NOW, 'pasteGuard'));
});

test('stored module lists are checked: unknown or empty lists drop the entry instead of widening it', () => {
  const list = sanitizeTrustList(
    [
      { pattern: 'a.example', addedAt: 1, expiresAt: null, modules: ['lookalike', 'downloads'] },
      { pattern: 'b.example', addedAt: 1, expiresAt: null, modules: [] },
      { pattern: 'c.example', addedAt: 1, expiresAt: null, modules: ['lookalike', 'everything'] },
      { pattern: 'd.example', addedAt: 1, expiresAt: null, modules: 'lookalike' },
      { pattern: 'e.example', addedAt: 1, expiresAt: null, modules: [...MODULE_IDS] },
    ],
    NOW,
  );
  assert.deepEqual(
    list.map((e) => [e.pattern, e.modules]),
    [
      ['a.example', ['lookalike', 'downloads']],
      ['e.example', undefined],
    ],
  );
});

test('core: a site trusted for sign-in warnings keeps its paste guard', async () => {
  const stored = { [SETTINGS_KEY]: { allowlist: [{ pattern: 'captcha-check.example', addedAt: 1, expiresAt: null, modules: ['lookalike'] }] } };
  const h = harness({}, stored);
  assert.equal(((await h.core.handleContent(clip(clickFixSample()), from(PAGE))) as ClipboardReply).action, 'block');
  const login = harness({}, { [SETTINGS_KEY]: { allowlist: [{ pattern: 'paypa1-login.example', addedAt: 1, expiresAt: null, modules: ['lookalike'] }] } });
  const r = (await login.core.handleContent({ type: 'check-login', title: 'PayPal: Log in to your account', pageText: '', referrer: '' }, from('https://paypa1-login.example/signin'))) as LoginReply;
  assert.equal(r.ui, 'none');
});

test('core: add-trust with a scope stores the module list; the state shows it', async () => {
  const h = harness();
  assert.deepEqual(await h.core.handlePage({ type: 'add-trust', pattern: 'shop.example', duration: 'day', scope: 'downloads' }), { ok: true });
  const s = (await h.core.handlePage({ type: 'get-state', url: 'https://shop.example/' })) as StateReply;
  assert.deepEqual(s.site.trust?.modules, ['downloads']);
});

test('popup: the narrow choice is the default, preferring the protection that warned on this site last', () => {
  const entry = (d: string, m: HistoryEntry['m']): HistoryEntry => ({ t: NOW, d, m, l: 'high', r: [], a: 'warned' });
  assert.equal(defaultTrustScope([], 'shop.example'), 'lookalike');
  assert.equal(defaultTrustScope([entry('other.example', 'pasteGuard'), entry('shop.example', 'downloads')], 'www.shop.example'), 'downloads');
  assert.equal(defaultTrustScope([entry('shop.example', 'pushLure')], 'news.shop.example'), 'pushLure');
  const t = (key: string): string => key;
  assert.equal(trustScopeText({ pattern: 'a.example', addedAt: 1, expiresAt: null }, t), 'trust_scope_all');
  assert.equal(trustScopeText({ pattern: 'a.example', addedAt: 1, expiresAt: null, modules: ['lookalike', 'downloads'] }, t), 'mod_lookalike, mod_downloads');
  const popup = readFileSync(new URL('../src/pages/popup.ts', import.meta.url), 'utf8');
  assert.ok(popup.indexOf("every.value = 'all'") > popup.indexOf('option.selected = id === preferred'), '"All protections" is offered after the narrow choices');
});

test('first-run page: only on a fresh install, never on an update', () => {
  assert.equal(showWelcome('install'), true);
  for (const reason of ['update', 'chrome_update', 'shared_module_update', undefined, '']) assert.equal(showWelcome(reason), false, String(reason));
  const worker = readFileSync(new URL('../src/background/service-worker.ts', import.meta.url), 'utf8');
  assert.match(worker, /onInstalled\.addListener\(\(details\) => \{\n\s+if \(showWelcome\(details\.reason\)\)/);
});

test('first-run page: three cards, the pin step and the optional helper, every string in every language', () => {
  const html = readFileSync(new URL('../src/pages/welcome.html', import.meta.url), 'utf8');
  assert.equal((html.match(/class="card"/g) ?? []).length, 3);
  for (const id of ['h-pin', 'helper', 'helper-save', 'more', 'done']) assert.match(html, new RegExp(`id="${id}"`), id);
  const keys = [...html.matchAll(/data-i18n(?:-label)?="([a-z_]+)"/g)].map((m) => m[1] as string);
  for (const lang of ['en', 'es', 'fr', 'pt', 'hi', 'id', 'ar', 'ur']) {
    const m = JSON.parse(readFileSync(new URL(`../src/locales/${lang}.json`, import.meta.url), 'utf8')) as Record<string, string>;
    for (const key of [...keys, 'trust_scope', 'trust_scope_all', 'trust_scope_only', 'popup_trusted_some']) assert.ok((m[key] ?? '').length > 0, `${lang} ${key}`);
    assert.ok(m['trust_scope_only']?.includes('{name}'), lang);
    assert.ok(m['popup_trusted_some']?.includes('{site}') && m['popup_trusted_some'].includes('{list}'), lang);
  }
  const css = readFileSync(new URL('../src/pages/pages.css', import.meta.url), 'utf8');
  assert.match(css, /button[^{]*\{[^}]*min-height: 44px/);
});
