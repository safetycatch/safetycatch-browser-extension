// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// 0.16.2: review fixes. Once a frame has spent its check budget, a write that is already on the clipboard
// (copy or cut event, execCommand('copy'), setData in a copy handler) is taken back again, with the full
// warning when it looks like a command (EXT-F1 regression of 0.16.0). The content script's
// decide-and-act logic and the replaced-warning answer are tested by behaviour (EXT-F10).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PasteSource } from '../src/shared/decisions.ts';
import type { ButtonId, ModelButton } from '../src/shared/model.ts';
import { answerReplaced, planAct, planLocal, type WriteStage } from '../src/shared/paste-flow.ts';

const RUNNABLE = { runnable: true, tampered: false } as const;
const PLAIN = { runnable: false, tampered: false } as const;
const base = (stage: WriteStage, source: PasteSource = 'programmatic') => ({ text: 'x', source, stage });

test('EXT-F1: past the budget, a write already on the clipboard is cleared; a command also gets the full warning', () => {
  for (const source of ['programmatic', 'hijack'] as const) {
    const cmd = planLocal({ ...base('written', source), ...RUNNABLE, inBudget: false });
    assert.deepEqual(cmd, { action: 'block', model: 'paste-block', clear: true, budgetNotice: false }, source);
    const act = planAct({ action: cmd.action, hasModel: true, note: 'note', shownInTop: false });
    assert.deepEqual(act, { clear: true, showBlock: true, showNotice: false }, `${source}: cleared and warned`);

    const plain = planLocal({ ...base('written', source), ...PLAIN, inBudget: false });
    assert.deepEqual(plain, { action: 'block', model: null, clear: true, budgetNotice: true }, `${source}: plain text is cleared with the notice`);
    assert.equal(planAct({ action: plain.action, hasModel: false, note: 'note', shownInTop: false }).clear, true);
  }
});

test('EXT-F1: past the budget, the writeText gate refuses without touching the clipboard', () => {
  for (const flags of [RUNNABLE, PLAIN]) {
    const p = planLocal({ ...base('gate'), ...flags, inBudget: false });
    assert.deepEqual(p, { action: 'block', model: null, clear: false, budgetNotice: true });
    assert.deepEqual(planAct({ action: p.action, hasModel: false, note: '', shownInTop: false }), { clear: false, showBlock: false, showNotice: false });
  }
});

test('EXT-F1: the person\'s own copy and the empty backstop check never count as refused writes', () => {
  assert.equal(planLocal({ ...base('written', 'selection'), ...PLAIN, inBudget: false }).action, 'allow');
  const sel = planLocal({ ...base('written', 'selection'), ...RUNNABLE, inBudget: false });
  assert.deepEqual(sel, { action: 'unchecked', model: 'unchecked', clear: false, budgetNotice: false });
  const backstop = planLocal({ text: '', source: 'programmatic', stage: 'written', ...PLAIN, inBudget: false });
  assert.notEqual(backstop.budgetNotice, true, 'no budget notice for the empty check');
  assert.equal(backstop.action, 'unchecked');
});

test('within the budget, an unanswered check is decided as before: block a command, never call it safe', () => {
  assert.deepEqual(planLocal({ ...base('written'), ...RUNNABLE, inBudget: true }), { action: 'block', model: 'paste-block', clear: true, budgetNotice: false });
  assert.deepEqual(planLocal({ ...base('gate'), ...RUNNABLE, inBudget: true }), { action: 'block', model: 'paste-block', clear: true, budgetNotice: false });
  assert.deepEqual(planLocal({ ...base('written'), ...PLAIN, inBudget: true }), { action: 'unchecked', model: 'unchecked', clear: false, budgetNotice: false });
});

test('planAct carries out every outcome', () => {
  assert.deepEqual(planAct({ action: 'block', hasModel: true, note: 'n', shownInTop: true }), { clear: true, showBlock: false, showNotice: false }, 'top frame already shows it');
  assert.deepEqual(planAct({ action: 'block', hasModel: true, note: '', shownInTop: false }), { clear: false, showBlock: true, showNotice: false });
  assert.deepEqual(planAct({ action: 'notice', hasModel: true, note: 'n', shownInTop: false }), { clear: false, showBlock: false, showNotice: true });
  assert.deepEqual(planAct({ action: 'unchecked', hasModel: false, note: 'n', shownInTop: false }), { clear: false, showBlock: false, showNotice: false });
  assert.deepEqual(planAct({ action: 'allow', hasModel: true, note: 'n', shownInTop: false }), { clear: false, showBlock: false, showNotice: false });
});

test('EXT-F10: a replaced warning is answered with its safe button, once; a failing handler is contained', () => {
  const b = (id: ModelButton['id'], style: ModelButton['style']): ModelButton => ({ id, label: id, style });
  const pressed: ButtonId[] = [];
  assert.equal(answerReplaced({ model: { buttons: [b('anyway', 'hold'), b('leave', 'primary')] }, onButton: (id) => pressed.push(id) }), 'leave');
  assert.deepEqual(pressed, ['leave'], 'never "continue anyway"');
  assert.equal(answerReplaced({ model: { buttons: [b('anyway', 'hold')] }, onButton: (id) => pressed.push(id) }), null);
  assert.deepEqual(pressed, ['leave'], 'no safe button: nothing pressed');
  assert.equal(answerReplaced(null), null);
  assert.equal(answerReplaced({ model: { buttons: [b('cancel', 'primary')] }, onButton: () => { throw new Error('boom'); } }), 'cancel');
});

test('governance: the docs check reads the README status version', async () => {
  const { readmeStatusVersion } = await import('../scripts/check-docs.ts');
  assert.equal(readmeStatusVersion('# X\n\n- **Status:** 0.16.2, test version.'), '0.16.2');
  assert.equal(readmeStatusVersion('**Status:** v1.2.3 beta'), '1.2.3');
  assert.equal(readmeStatusVersion('# No status here'), null);
});
