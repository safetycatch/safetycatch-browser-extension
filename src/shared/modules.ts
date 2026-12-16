// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/** The ten protections. Each can be switched off on its own. (0.15.0: `hiddenPrompt`, hidden instructions for AI assistants.) */
export const MODULE_IDS = ['pasteGuard', 'authFlow', 'lookalike', 'platformLure', 'aiPaste', 'downloads', 'supportScam', 'pushLure', 'codeRelay', 'hiddenPrompt'] as const;

export type ModuleId = (typeof MODULE_IDS)[number];

export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && (MODULE_IDS as readonly string[]).includes(value);
}
