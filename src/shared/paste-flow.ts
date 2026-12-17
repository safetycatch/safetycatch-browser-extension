// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

// The content script's clipboard decisions without the DOM, so that they can be
// unit-tested by behaviour: what to do when the service worker could not check
// a write (planLocal), and how to carry out any outcome (planAct).

import { decidePaste, type PasteAction, type PasteSource } from './decisions.ts';
import { safeDefaultButton, type ButtonId, type WarningModel } from './model.ts';

/**
 * Where a page's write stands when it is judged.
 * - `gate`: the page called `navigator.clipboard.writeText` and is waiting for
 *   our answer; a refusal means the text never reaches the clipboard.
 * - `written`: the text is already on the clipboard (copy or cut event,
 *   `execCommand('copy')`, `setData` in a copy handler); a refusal must
 *   replace it.
 */
export type WriteStage = 'gate' | 'written';

export interface LocalInput {
  text: string;
  source: PasteSource;
  /** False when this frame has spent its checks for the minute. */
  inBudget: boolean;
  runnable: boolean;
  tampered: boolean;
  stage: WriteStage;
}

export interface LocalPlan {
  action: PasteAction;
  /** Which local warning to build: the paste block, the "could not check" notice, or none. */
  model: 'paste-block' | 'unchecked' | null;
  /** Replace what is on the clipboard with our short note. */
  clear: boolean;
  /** Also show the rate-limited "could not check" notice. */
  budgetNotice: boolean;
}

/** The service worker did not answer, or this frame spent its check budget: decide locally and never call it safe. */
export function planLocal(i: LocalInput): LocalPlan {
  const budgetSpent = !i.inBudget && i.text !== ''; // the empty backstop check never counts as a write to refuse
  const action = decidePaste({ command: 'unknown', page: 'unknown', source: i.source, runnable: i.runnable, tampered: i.tampered, budgetSpent });
  if (budgetSpent && action === 'block') {
    if (i.stage === 'gate') {
      // Refused before it reached the clipboard: leave the clipboard alone.
      return { action, model: null, clear: false, budgetNotice: true };
    }
    // Already on the clipboard: take it back, and show the full warning when it looks like a command.
    return i.runnable
      ? { action, model: 'paste-block', clear: true, budgetNotice: false }
      : { action, model: null, clear: true, budgetNotice: true };
  }
  if (action === 'block') return { action, model: 'paste-block', clear: true, budgetNotice: false };
  if (action === 'unchecked') return { action, model: 'unchecked', clear: false, budgetNotice: false };
  return { action, model: null, clear: false, budgetNotice: false };
}

export interface ActInput {
  action: PasteAction;
  hasModel: boolean;
  /** Text to put on the clipboard instead; empty = leave the clipboard alone. */
  note: string;
  /** The top frame already shows the warning. */
  shownInTop: boolean;
}

export interface ActPlan {
  clear: boolean;
  showBlock: boolean;
  showNotice: boolean;
}

/** How an outcome is carried out. */
export function planAct(o: ActInput): ActPlan {
  if (o.action === 'block') return { clear: o.note !== '', showBlock: o.hasModel && !o.shownInTop, showNotice: false };
  if (o.action === 'notice' || o.action === 'unchecked') return { clear: false, showBlock: false, showNotice: o.hasModel && !o.shownInTop };
  return { clear: false, showBlock: false, showNotice: false };
}

/**
 * A full-page warning is being replaced by another: give the old one its safe
 * answer (never "continue anyway") so that nothing waits on it. Returns the
 * button that was pressed, or null when the old warning has no safe button.
 */
export function answerReplaced(replaced: { model: Pick<WarningModel, 'buttons'>; onButton: (id: ButtonId) => void } | null): ButtonId | null {
  if (!replaced) return null;
  const id = safeDefaultButton(replaced.model);
  if (id === null) return null;
  try {
    replaced.onButton(id);
  } catch {
    // the old warning's own handler failed: the new warning is already shown
  }
  return id;
}
