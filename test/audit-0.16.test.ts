// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// 0.16.0: round-5 review fixes. The check budget can no longer be spent to get unchecked writes through (EXT-F1),
// a browser policy and strict mode hold in the content script and on import (F2, F7), a replaced full-page
// warning gets its safe answer (F4), a closed download prompt is no dead end (F5), and the content script's
// own decisions have unit tests (F10).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { aiPasteActive, createRateLimiter, familyLines } from '../src/shared/content-gates.ts';
import { decidePaste } from '../src/shared/decisions.ts';
import { safeDefaultButton, type ModelButton } from '../src/shared/model.ts';
import { defaultSettings, effectiveSettings, exportSettings, SETTINGS_KEY, type Settings } from '../src/shared/settings.ts';
import { docProblems, relativeLinks } from '../scripts/check-docs.ts';
import { engineMismatch, readEngineLock } from '../scripts/engine-lock.ts';
import { harness } from './helpers.ts';

const NOW = 1_800_000_000_000;

test('EXT-F1: once the budget is spent, programmatic and hijacked writes are refused; the person\'s own copy is not', () => {
  for (const source of ['programmatic', 'hijack'] as const) {
    assert.equal(decidePaste({ command: 'unknown', page: 'unknown', source, runnable: false, budgetSpent: true }), 'block', source);
    assert.equal(decidePaste({ command: 'unknown', page: 'unknown', source, runnable: false }), 'unchecked', `${source}: within the budget nothing changes`);
  }
  assert.equal(decidePaste({ command: 'unknown', page: 'unknown', source: 'selection', runnable: false, budgetSpent: true }), 'allow');
  assert.equal(decidePaste({ command: 'unknown', page: 'unknown', source: 'selection', runnable: true, budgetSpent: true }), 'unchecked');
  // An engine answer is never overridden by the budget flag.
  assert.equal(decidePaste({ command: 'low', page: 'low', source: 'programmatic', runnable: false, budgetSpent: true }), 'allow');
});

// 0.16.2: the source-text check that stood here asserted the 0.16.0 branch that left an already-written
// refusal on the clipboard (review EXT-F1). The behaviour is now tested in test/audit-0.16.2.test.ts.
test('EXT-F1: the content script decides through the tested paste-flow module', () => {
  const src = readFileSync(new URL('../src/content/isolated.ts', import.meta.url), 'utf8');
  assert.match(src, /planLocal\(\{ text, source, inBudget,/);
  assert.match(src, /guardWrite\(m\.text, 'programmatic', 'gate'\)/, 'only the writeText gate is a gate');
});

test('F10: the rate limiter allows 30 checks a minute and recovers', () => {
  const take = createRateLimiter(30, 60_000);
  for (let i = 0; i < 30; i++) assert.equal(take(NOW + i), true);
  assert.equal(take(NOW + 31), false);
  assert.equal(take(NOW + 59_000), false, 'still inside the minute');
  assert.equal(take(NOW + 60_001), true, 'the first stamp has aged out');
});

test('F2: the settings in force put a policy on top of the stored settings', () => {
  const stored = { ...defaultSettings(), modules: { ...defaultSettings().modules, aiPaste: false }, strict: false };
  const s = effectiveSettings(stored, { modules: { aiPaste: true }, strict: true, helper: 'Family IT' }, NOW);
  assert.equal(s.modules.aiPaste, true);
  assert.equal(s.strict, true);
  assert.equal(s.helper, 'Family IT');
  assert.equal(effectiveSettings(stored, undefined, NOW).modules.aiPaste, false, 'no policy: the person\'s choice');
  assert.equal(effectiveSettings(stored, 'not an object', NOW).modules.aiPaste, false);
});

test('F2/F10: the AI-paste gate follows the settings in force and per-protection trust', () => {
  const stored: Settings = { ...defaultSettings(), modules: { ...defaultSettings().modules, aiPaste: false } };
  assert.equal(aiPasteActive(effectiveSettings(stored, undefined, NOW), 'chatgpt.com', '/', 'chatgpt.com', NOW), false);
  assert.equal(aiPasteActive(effectiveSettings(stored, { modules: { aiPaste: true } }, NOW), 'chatgpt.com', '/', 'chatgpt.com', NOW), true, 'a policy lock wins');
  assert.equal(aiPasteActive(null, 'chatgpt.com', '/', 'chatgpt.com', NOW), true, 'before the settings are read: the built-in list');
  assert.equal(aiPasteActive(null, 'news.example', '/', 'news.example', NOW), false);
  const trusted: Settings = { ...defaultSettings(), allowlist: [{ pattern: 'chatgpt.com', addedAt: NOW, expiresAt: null, modules: ['aiPaste'] }] };
  assert.equal(aiPasteActive(trusted, 'chatgpt.com', '/', 'chatgpt.com', NOW), false, 'trusted for this protection');
});

test('F7: warnings built without the service worker carry strict mode and the helper', () => {
  const t = (key: string, p?: Readonly<Record<string, string>>): string => (key === 'family_ask' ? `Ask ${p?.['name']}` : key === 'family_strict_note' ? 'No continue anyway' : '');
  assert.deepEqual(familyLines(null, t), {});
  assert.deepEqual(familyLines({ ...defaultSettings(), strict: true, helper: 'Sam' }, t), { ask: 'Ask Sam', strict: 'No continue anyway' });
  assert.deepEqual(familyLines({ ...defaultSettings(), strict: false, helper: '' }, t), {});
  const src = readFileSync(new URL('../src/content/isolated.ts', import.meta.url), 'utf8');
  assert.equal((src.match(/\.\.\.familyFields\(\)/g) ?? []).length, 2, 'both local warning builders use it');
});

test('F4: a replaced warning gets its safe answer, never "continue anyway"', () => {
  const b = (id: ModelButton['id'], style: ModelButton['style']): ModelButton => ({ id, label: id, style });
  assert.equal(safeDefaultButton({ buttons: [b('cancel', 'primary'), b('paste', 'secondary')] }), 'cancel');
  assert.equal(safeDefaultButton({ buttons: [b('anyway', 'hold'), b('leave', 'primary')] }), 'leave');
  assert.equal(safeDefaultButton({ buttons: [b('anyway', 'hold'), b('clear', 'secondary')] }), 'clear');
  assert.equal(safeDefaultButton({ buttons: [b('anyway', 'hold')] }), null);
  const ui = readFileSync(new URL('../src/content/ui.ts', import.meta.url), 'utf8');
  assert.match(ui, /const replaced = modal;\s*closeModal\(\);/);
  assert.match(ui, /answerReplaced\(replaced\)/, 'behaviour tested in audit-0.16.2');
});

test('F2: an imported settings file cannot change what a policy fixes', async () => {
  const h = harness({ managed: async () => ({ modules: { aiPaste: true }, strict: true }) });
  const imported: Settings = { ...defaultSettings(), strict: false, helper: 'Imported', modules: { ...defaultSettings().modules, aiPaste: false, codeRelay: false } };
  assert.deepEqual(await h.core.handlePage({ type: 'import-settings', json: exportSettings(imported, NOW) }), { ok: true });
  const stored = (await h.local.get(SETTINGS_KEY)) as Settings;
  assert.equal(stored.modules.aiPaste, true, 'locked: the stored value is kept');
  assert.equal(stored.strict, false, 'locked strict keeps the person\'s own (default) value, the policy is never written');
  assert.equal(stored.modules.codeRelay, false, 'not locked: imported');
  assert.equal(stored.helper, 'Imported', 'not locked: imported');
});

test('F5: closing the download prompt cancels a paused download; a finished file is left alone', async () => {
  const h = harness();
  const risky = { id: 41, url: 'https://files.example/get/Invoice_2026.pdf.js', referrer: 'https://mail.example/inbox', filename: '' };
  assert.equal(await h.core.downloadSeen(risky, ''), true);
  await h.core.downloadFinished(41, false);
  assert.equal(await h.core.pendingCount(), 1);
  assert.deepEqual(await h.core.downloadPromptClosed(41), { ok: true, ops: ['cancel', 'erase'] });
  assert.equal(await h.core.pendingCount(), 0, 'the badge count drops');
  assert.deepEqual(await h.core.downloadPromptClosed(41), { ok: false, ops: [] }, 'already decided');

  const done = { ...risky, id: 42 };
  assert.equal(await h.core.downloadSeen(done, ''), true);
  await h.core.downloadFinished(42, true);
  assert.deepEqual(await h.core.downloadPromptClosed(42), { ok: false, ops: [] }, 'never deleted without a choice');
  assert.deepEqual(await h.core.downloadPromptClosed(999), { ok: false, ops: [] });
});

test('F5: the service worker maps prompt windows and tabs to their download', () => {
  const sw = readFileSync(new URL('../src/background/service-worker.ts', import.meta.url), 'utf8');
  assert.match(sw, /chrome\.windows\.onRemoved\?\.addListener/);
  assert.match(sw, /promptClosed\(`t\$\{tabId\}`\)/);
});

test('F9: the engine is pinned: engine.lock.json is valid and every workflow checks out that commit', () => {
  const lock = readEngineLock(fileURLToPath(new URL('..', import.meta.url)));
  assert.match(lock.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(engineMismatch(lock, { version: lock.version, commit: lock.commit }), []);
  assert.equal(engineMismatch(lock, { version: '0.0.1', commit: null }).length, 1, 'another version is refused');
  assert.equal(engineMismatch(lock, { version: lock.version, commit: 'f'.repeat(40) }).length, 1, 'another commit is refused');
  for (const wf of ['ci.yml', 'release.yml']) {
    const y = readFileSync(new URL(`../.github/workflows/${wf}`, import.meta.url), 'utf8');
    const engineCheckouts = y.split('repository: ${{ github.repository_owner }}/safetycatch-engine').length - 1;
    const pinned = y.split('ref: ${{ steps.engine.outputs.commit }}').length - 1;
    assert.ok(engineCheckouts > 0 && engineCheckouts === pinned, `${wf}: every engine checkout is pinned`);
  }
  assert.match(readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8'), /node scripts\/engine-lock\.ts/);
});

test('governance: the docs check finds relative links, skips web links and code, and passes on this repository', () => {
  assert.deepEqual(relativeLinks('See [a](docs/A.md#x), [web](https://example.test/), [top](#top) and `[c](../no.md)`.\n```\n[d](../nope.md)\n```'), ['docs/A.md#x']);
  assert.deepEqual(docProblems(fileURLToPath(new URL('..', import.meta.url))), []);
});
