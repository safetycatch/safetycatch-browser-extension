// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// Toolbar popup: status for the current site, protection switches, "trust this
// site" (press-and-hold, with an end date) and the list of recent warnings.

import { TRUST_DURATIONS } from '../shared/allowlist.ts';
import { MODULE_IDS } from '../shared/modules.ts';
import { defaultTrustScope, protectionStatus, trustScopeText } from './status.ts';
import type { TrustScope } from '../shared/protocol.ts';
import { applyI18n, el, formatTime, holdButton, loadState, send, type Loaded } from './common.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const RECENT_SHOWN = 8;

async function currentUrl(): Promise<string> {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0]?.url ?? '';
  } catch {
    return '';
  }
}

function render(loaded: Loaded, url: string): void {
  const { state, t } = loaded;
  applyI18n(document, t, state.locale, state.dir);
  const refresh = async (): Promise<void> => {
    const next = await loadState(url);
    if (next) render(next, url);
  };

  const status = $('status');
  const site = state.site;
  if (!site.canRun) status.textContent = t('popup_cannot');
  else if (site.trust?.modules) status.textContent = t('popup_trusted_some', { site: site.host, list: trustScopeText(site.trust, t) });
  else if (site.trust) status.textContent = site.trust.expiresAt === null ? t('popup_trusted_forever', { site: site.host }) : t('popup_trusted', { site: site.host, date: formatTime(site.trust.expiresAt, state.locale) });
  else {
    const line = protectionStatus(state.settings.modules);
    status.textContent =
      line.key === 'popup_all_off' ? t('popup_all_off') : line.key === 'popup_some_off' ? t('popup_some_off', { site: site.host, n: line.params.n, total: line.params.total }) : t('popup_on', { site: site.host });
  }
  status.className = site.canRun && !(site.trust && !site.trust.modules) && protectionStatus(state.settings.modules).on ? 'status on' : 'status off';

  const modules = $('modules');
  modules.replaceChildren();
  for (const id of MODULE_IDS) {
    const label = el('label', undefined, 'switch');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = state.settings.modules[id];
    if (state.locked.includes(`modules.${id}`)) {
      // 0.12.0: set by browser policy; the options page already showed this, the popup let people click it.
      box.disabled = true;
      label.classList.add('locked');
      label.title = t('opt_locked');
    }
    box.addEventListener('change', () => {
      if (box.checked) {
        void send({ type: 'set-module', module: id, enabled: true }).then(refresh);
        return;
      }
      // 0.12.0: switching a protection off takes a hold, like trusting a site. Remote-support scammers tell people to
      // untick these, and one click was easier than the warning it switches off.
      box.checked = true;
      if (label.nextElementSibling?.classList.contains('off-confirm')) return;
      const confirm = el('div', undefined, 'off-confirm');
      confirm.setAttribute('role', 'group');
      const hold = el('button');
      hold.type = 'button';
      hold.append(el('span', t('popup_off_hold'), 'lbl'));
      holdButton(hold, () => {
        void send({ type: 'set-module', module: id, enabled: false }).then(refresh);
      });
      const cancel = el('button', t('btn_cancel'), 'plain');
      cancel.type = 'button';
      cancel.addEventListener('click', () => {
        confirm.remove();
        box.focus();
      });
      const row = el('div', undefined, 'row');
      row.append(cancel);
      confirm.append(el('p', t('popup_off_warn'), 'hint'), hold, row);
      label.after(confirm);
      hold.focus();
    });
    label.append(box, el('span', t(`mod_${id}`)));
    modules.append(label);
  }

  const trust = $('trust');
  trust.replaceChildren();
  trust.hidden = !site.canRun;
  if (site.canRun) {
    trust.append(el('h2', t('trust_title')));
    if (site.trust) {
      const pattern = site.trust.pattern;
      const stop = el('button', t('trust_remove'));
      stop.type = 'button';
      stop.addEventListener('click', () => {
        void send({ type: 'remove-trust', pattern }).then(refresh);
      });
      trust.append(stop);
    }
    // 0.13.0: a site trusted for some protections can be trusted for one more.
    if (!site.trust || site.trust.modules) {
      trust.append(el('p', t('trust_warn'), 'hint'));
      // What to switch off: one protection (the one that warned here last, by default) or all of them.
      const scopeLabel = el('label', t('trust_scope'));
      const scope = el('select');
      const preferred = defaultTrustScope(state.history, site.host);
      for (const id of MODULE_IDS) {
        if (site.trust?.modules?.includes(id)) continue;
        const option = el('option', t('trust_scope_only', { name: t(`mod_${id}`) }));
        option.value = id;
        option.selected = id === preferred;
        scope.append(option);
      }
      const every = el('option', t('trust_scope_all'));
      every.value = 'all';
      scope.append(every);
      scopeLabel.append(' ', scope);
      trust.append(scopeLabel);
      const pick = el('label', t('trust_for'));
      const select = el('select');
      for (const key of Object.keys(TRUST_DURATIONS)) {
        const option = el('option', t(`dur_${key}`));
        option.value = key;
        option.selected = key === 'day';
        select.append(option);
      }
      pick.append(' ', select);
      const hold = el('button');
      hold.type = 'button';
      hold.append(el('span', t('trust_hold', { site: site.host }), 'lbl'));
      holdButton(hold, () => {
        void send({ type: 'add-trust', pattern: site.host, duration: select.value, scope: scope.value as TrustScope }).then(refresh);
      });
      trust.append(pick, hold, el('p', t('hold_hint'), 'hint'));
    }
  }

  const recent = $('recent');
  recent.replaceChildren();
  const entries = state.history.slice(0, RECENT_SHOWN);
  if (entries.length === 0) recent.append(el('li', t('recent_none'), 'hint'));
  for (const e of entries) {
    const item = el('li');
    item.append(el('strong', e.d), el('span', ` · ${t(`mod_${e.m}`)} · ${state.levels[e.l]}`), el('time', formatTime(e.t, state.locale)));
    recent.append(item);
  }
  $('clear').hidden = entries.length === 0;
  $('version').textContent = t('opt_version', { version: state.version, engine: state.engineVersion });
}

async function main(): Promise<void> {
  const url = await currentUrl();
  const loaded = await loadState(url);
  if (!loaded) {
    // Fail safe: say that protection may be limited, never "all good".
    const status = $('status');
    status.textContent = chrome.i18n.getMessage('status_error');
    status.className = 'status off';
    return;
  }
  $('clear').addEventListener('click', () => {
    void send({ type: 'clear-history' }).then(async () => {
      const next = await loadState(url);
      if (next) render(next, url);
    });
  });
  $('options').addEventListener('click', () => {
    void chrome.runtime.openOptionsPage();
  });
  render(loaded, url);
}

void main();
