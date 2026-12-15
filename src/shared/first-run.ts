// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/** The first-run page, an extension page (no host permission, nothing loaded from the web). */
export const WELCOME_PAGE = 'welcome.html';

/**
 * 0.13.0: open the first-run page only on a fresh install. Never on an update (people would see it again with every
 * release) and never when the browser itself updates.
 */
export function showWelcome(reason: unknown): boolean {
  return reason === 'install';
}
