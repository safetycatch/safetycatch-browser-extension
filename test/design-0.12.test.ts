// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// 0.12.0 design fixes from the third audit's design review: an honest popup status, policy-locked switches that are
// not written, and focus rings that reach 3:1 against the surface they sit on (WCAG 1.4.11).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MODULE_IDS, type ModuleId } from '../src/shared/modules.ts';
import { SETTINGS_KEY, type Settings } from '../src/shared/settings.ts';
import { protectionStatus } from '../src/pages/status.ts';
import { harness } from './helpers.ts';

const all = (on: boolean): Record<ModuleId, boolean> => Object.fromEntries(MODULE_IDS.map((id) => [id, on])) as Record<ModuleId, boolean>;

test('popup status: all on, some off, all off', () => {
  assert.deepEqual(protectionStatus(all(true)), { key: 'popup_on', params: { n: 0, total: MODULE_IDS.length }, on: true });
  const some = protectionStatus({ ...all(true), pasteGuard: false, downloads: false });
  assert.equal(some.key, 'popup_some_off');
  assert.equal(some.params.n, 2);
  assert.equal(some.on, false);
  assert.equal(protectionStatus(all(false)).key, 'popup_all_off');
});

test('the new popup strings exist in every language and keep their placeholders', () => {
  for (const lang of ['en', 'es', 'fr', 'pt', 'hi', 'id', 'ar', 'ur']) {
    const m = JSON.parse(readFileSync(new URL(`../src/locales/${lang}.json`, import.meta.url), 'utf8')) as Record<string, string>;
    for (const key of ['popup_some_off', 'popup_all_off', 'popup_off_warn', 'popup_off_hold']) assert.ok((m[key] ?? '').length > 0, `${lang} ${key}`);
    for (const ph of ['{site}', '{n}', '{total}']) assert.ok(m['popup_some_off']?.includes(ph), `${lang} ${ph}`);
  }
});

test('a protection fixed by browser policy is not written by the popup', async () => {
  const h = harness({ managed: async () => ({ modules: { pasteGuard: true } }) }, { [SETTINGS_KEY]: { modules: { pasteGuard: true } } });
  const reply = (await h.core.handlePage({ type: 'set-module', module: 'pasteGuard', enabled: false })) as { ok: boolean; error?: string };
  assert.deepEqual(reply, { ok: false, error: 'locked' });
  await h.core.idle();
  const stored = (await h.local.get(SETTINGS_KEY)) as Settings;
  assert.equal(stored.modules.pasteGuard, true);
  const free = (await h.core.handlePage({ type: 'set-module', module: 'downloads', enabled: false })) as { ok: boolean };
  assert.equal(free.ok, true);
});

// WCAG relative luminance contrast.
const lum = (hex: string): number => {
  const v = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
};
const contrast = (a: string, b: string): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

test('focus rings reach 3:1 on the light and dark surfaces', () => {
  const ui = readFileSync(new URL('../src/content/ui.ts', import.meta.url), 'utf8');
  const light = [...ui.matchAll(/focus-visible\{outline:3px solid (#[0-9a-f]{6})/g)].map((m) => m[1]!);
  assert.ok(light.length >= 2);
  for (const c of light) assert.ok(contrast(c, '#ffffff') >= 3, `${c} on white`);
  const dark = /outline-color:(#[0-9a-f]{6})/.exec(ui)?.[1] ?? '';
  assert.ok(contrast(dark, '#111827') >= 3, `${dark} on the dark card`);
  const css = readFileSync(new URL('../src/pages/pages.css', import.meta.url), 'utf8');
  // 0.15.0: the light value comes from the shared tokens file (var(--sc-focus), its first, light-scheme value).
  const tokens = readFileSync(new URL('../src/pages/safetycatch-tokens.css', import.meta.url), 'utf8');
  const shared = /--sc-focus: (#[0-9a-f]{6})/.exec(tokens)?.[1] ?? '';
  const focus = [...css.matchAll(/--focus: (#[0-9a-f]{6}|var\(--sc-focus\))/g)].map((m) => (m[1] === 'var(--sc-focus)' ? shared : m[1]!));
  assert.equal(focus.length, 2);
  assert.ok(contrast(focus[0]!, '#ffffff') >= 3);
  assert.ok(contrast(focus[1]!, '#111827') >= 3);
});
