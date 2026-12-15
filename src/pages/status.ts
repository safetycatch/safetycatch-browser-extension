// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// What the popup's status line says for a site where SafetyCatch can run and the site is not trusted. 0.12.0: it
// said "Protection is on" even when every protection was switched off, which is exactly what a remote-support
// scammer asks people to do (design review, third audit).

import type { TrustEntry } from '../shared/allowlist.ts';
import type { HistoryEntry } from '../shared/history.ts';
import type { Translate } from '../shared/i18n.ts';
import { MODULE_IDS, type ModuleId } from '../shared/modules.ts';

export interface StatusLine {
  key: 'popup_on' | 'popup_some_off' | 'popup_all_off';
  params: { n: number; total: number };
  on: boolean;
}

/**
 * 0.13.0: the protection a "trust this site" choice switches off unless the person picks "all": the one that warned on
 * this site most recently, or the look-alike sign-in warning (the commonest reason people trust a site).
 */
export function defaultTrustScope(history: readonly HistoryEntry[], host: string): ModuleId {
  const site = host.replace(/^www\./, '');
  const hit = history.find((e) => e.d === site || site.endsWith(`.${e.d}`));
  return hit?.m ?? 'lookalike';
}

/** "all protections", or the names of the protections an entry switches off. */
export function trustScopeText(entry: TrustEntry, t: Translate): string {
  return entry.modules ? entry.modules.map((m) => t(`mod_${m}`)).join(', ') : t('trust_scope_all');
}

export function protectionStatus(modules: Readonly<Record<ModuleId, boolean>>): StatusLine {
  const total = MODULE_IDS.length;
  const n = MODULE_IDS.filter((id) => modules[id] !== true).length;
  if (n === 0) return { key: 'popup_on', params: { n, total }, on: true };
  if (n === total) return { key: 'popup_all_off', params: { n, total }, on: false };
  return { key: 'popup_some_off', params: { n, total }, on: false };
}
