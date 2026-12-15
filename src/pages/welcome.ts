// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// First-run page (0.13.0), opened once after a fresh install: what SafetyCatch watches, what a warning looks like,
// that nothing leaves the device, how to pin the icon, and an optional person to ask (the family-safety helper).
// People who installed a quiet extension thought it was broken (Privacy Badger added the same kind of page).

import { applyI18n, loadState, send } from './common.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function main(): Promise<void> {
  const loaded = await loadState();
  if (!loaded) {
    const error = $('load-error');
    error.textContent = chrome.i18n.getMessage('status_error');
    error.hidden = false;
    return;
  }
  const { state, t } = loaded;
  applyI18n(document, t, state.locale, state.dir);
  document.title = t('welcome_title');
  $('version').textContent = t('opt_version', { version: state.version, engine: state.engineVersion });

  // A helper fixed by browser policy (a family or school set it up) is not offered here.
  const helper = $<HTMLInputElement>('helper');
  $('helper-section').hidden = state.locked.includes('helper');
  helper.value = state.settings.helper;
  $('helper-save').addEventListener('click', () => {
    void send<{ ok: boolean }>({ type: 'set-family', helper: helper.value, strict: state.settings.strict }).then((r) => {
      $('helper-status').textContent = r?.ok ? t('opt_saved') : t('status_error');
    });
  });
  $('more').addEventListener('click', () => {
    void chrome.runtime.openOptionsPage();
  });
  $('done').addEventListener('click', () => {
    window.close();
  });
}

void main();
