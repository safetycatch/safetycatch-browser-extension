// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

// Small decisions the content script makes on its own, kept free of the DOM so they have unit tests
// (round-5 review: this logic was covered only by the hand-run browser smoke test).

import { findTrust } from './allowlist.ts';
import type { WarningModel } from './model.ts';
import type { Settings } from './settings.ts';
import { DEFAULT_AI_SITES } from './settings.ts';
import { matchesSite } from './sites.ts';

/** At most `max` checks in any `windowMs`: the content script sends no more than this to the service worker. */
export function createRateLimiter(max: number, windowMs: number): (now: number) => boolean {
  const stamps: number[] = [];
  return (now: number): boolean => {
    while (stamps.length > 0 && now - (stamps[0] as number) > windowMs) stamps.shift();
    if (stamps.length >= max) return false;
    stamps.push(now);
    return true;
  };
}

/**
 * Whether the AI-chat paste check runs on this page. Before the settings are read, the built-in list of AI
 * chat sites decides. `settings` must be the settings in force (policy on top), see effectiveSettings.
 */
export function aiPasteActive(settings: Settings | null, host: string, path: string, topHost: string, now: number): boolean {
  if (!settings) return matchesSite(host, path, DEFAULT_AI_SITES);
  return settings.modules.aiPaste && matchesSite(host, path, settings.aiSites) && !findTrust(topHost, settings.allowlist, now, 'aiPaste');
}

/** Family-safety lines for a warning built without the service worker; `t` reads the browser-language catalog. */
export function familyLines(settings: Settings | null, t: (key: string, params?: Readonly<Record<string, string>>) => string): Pick<WarningModel, 'ask' | 'strict'> {
  const out: Pick<WarningModel, 'ask' | 'strict'> = {};
  if (!settings) return out;
  if (settings.helper) {
    const ask = t('family_ask', { name: settings.helper });
    if (ask) out.ask = ask;
  }
  if (settings.strict) {
    const note = t('family_strict_note');
    if (note) out.strict = note;
  }
  return out;
}
