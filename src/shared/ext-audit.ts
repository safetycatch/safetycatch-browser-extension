// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// "Check my other extensions": looks at what the browser reports about the
// other installed extensions (where they came from and what they may do) and
// points out the ones worth a second look. Pure logic, no browser calls.
//
// This reads permissions only. It cannot tell an honest extension from a
// dishonest one with the same permissions, and it has no list of known-bad
// extensions; the wording shown to the person says so.

/** The fields of the browser's `management.ExtensionInfo` that the audit reads. */
export interface ExtensionFacts {
  id: string;
  name: string;
  type?: string;
  enabled?: boolean;
  installType?: string;
  updateUrl?: string;
  disabledReason?: string;
  permissions?: readonly string[];
  hostPermissions?: readonly string[];
}

type AuditLevel = 'review' | 'note' | 'ok';

/** Each reason has a message `audit_r_<reason>` in the catalogs. */
export const AUDIT_REASONS = ['perm_increase', 'sideload', 'not_store', 'dev_powerful', 'debugger', 'native', 'proxy', 'all_sites', 'cookies', 'web_request', 'clipboard', 'management', 'history', 'dev', 'admin'] as const;
type AuditReason = (typeof AUDIT_REASONS)[number];

export interface AuditItem {
  id: string;
  name: string;
  enabled: boolean;
  level: AuditLevel;
  reasons: AuditReason[];
}

/** Update servers of the browsers' own stores. An extension that updates from anywhere else is not a store extension. */
const STORE_UPDATE_HOSTS: readonly string[] = ['clients2.google.com', 'clients2.googleusercontent.com', 'edge.microsoft.com', 'extension-updates.opera.com', 'addons.mozilla.org', 'versioncheck.addons.mozilla.org'];

const ALL_SITES_RE = /^(?:<all_urls>|\*:\/\/\*\/\*|https?:\/\/\*\/\*|\*:\/\/\*\.\*\/\*)$/;
const RANK: Readonly<Record<AuditLevel, number>> = { review: 0, note: 1, ok: 2 };
const MAX_NAME = 80;

function updatesFromStore(updateUrl: string): boolean {
  try {
    const url = new URL(updateUrl);
    return url.protocol === 'https:' && STORE_UPDATE_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

function auditOne(ext: ExtensionFacts): AuditItem {
  const perms = new Set(ext.permissions ?? []);
  const allSites = (ext.hostPermissions ?? []).some((h) => ALL_SITES_RE.test(h));
  const review: AuditReason[] = [];
  const note: AuditReason[] = [];
  const info: AuditReason[] = [];

  // Where it came from.
  if (ext.disabledReason === 'permissions_increase') review.push('perm_increase');
  // Loaded from a folder, with access to every site and to cookies, history or web traffic: the shape of
  // the extensions that malware installers register themselves (Microsoft Security Blog, 2026-12-08). A
  // developer's own work in progress has the same shape, so the wording asks "did you load it yourself?".
  const powerful = allSites && (perms.has('cookies') || perms.has('history') || perms.has('webRequest') || perms.has('webRequestBlocking') || perms.has('debugger') || perms.has('nativeMessaging') || perms.has('proxy'));
  if (ext.installType === 'sideload') review.push('sideload');
  else if (ext.installType === 'development' && powerful) review.push('dev_powerful');
  else if (ext.installType === 'development') note.push('dev');
  else if (ext.installType === 'admin') info.push('admin');
  if (ext.installType === 'normal' && typeof ext.updateUrl === 'string' && ext.updateUrl !== '' && !updatesFromStore(ext.updateUrl)) review.push('not_store');

  // What it may do.
  if (perms.has('debugger')) review.push('debugger');
  if (perms.has('nativeMessaging')) note.push('native');
  if (perms.has('proxy')) note.push('proxy');
  if (allSites) note.push('all_sites');
  if (allSites && perms.has('cookies')) note.push('cookies');
  if (allSites && (perms.has('webRequest') || perms.has('webRequestBlocking'))) note.push('web_request');
  if (perms.has('clipboardRead')) note.push('clipboard');
  if (perms.has('management')) note.push('management');
  if (perms.has('history')) note.push('history');

  const level: AuditLevel = review.length > 0 ? 'review' : note.length > 0 ? 'note' : 'ok';
  return { id: ext.id, name: ext.name.slice(0, MAX_NAME), enabled: ext.enabled !== false, level, reasons: [...review, ...note, ...info] };
}

/**
 * Audit the list from `management.getAll()`. Themes, apps and SafetyCatch itself
 * are left out. The most notable extensions come first.
 */
export function auditExtensions(all: readonly ExtensionFacts[], selfId: string): AuditItem[] {
  return all
    .filter((e) => typeof e.id === 'string' && typeof e.name === 'string' && e.id !== selfId && (e.type === undefined || e.type === 'extension'))
    .map(auditOne)
    .sort((a, b) => RANK[a.level] - RANK[b.level] || a.name.localeCompare(b.name));
}
