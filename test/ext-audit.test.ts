// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUDIT_REASONS, auditExtensions, type ExtensionFacts } from '../src/shared/ext-audit.ts';
import { UI_LOCALES } from '../src/shared/i18n.ts';
import { readLocale } from '../scripts/locales.ts';

const SELF = 'self-id';
const STORE = 'https://clients2.google.com/service/update2/crx';
const ext = (over: Partial<ExtensionFacts>): ExtensionFacts => ({ id: 'a', name: 'A', type: 'extension', enabled: true, installType: 'normal', updateUrl: STORE, permissions: [], hostPermissions: [], ...over });
const one = (over: Partial<ExtensionFacts>) => auditExtensions([ext(over)], SELF)[0]!;

test('a store extension with narrow permissions is not pointed out', () => {
  const item = one({ permissions: ['storage', 'alarms'], hostPermissions: ['https://example.com/*'] });
  assert.equal(item.level, 'ok');
  assert.deepEqual(item.reasons, []);
});

test('an extension the browser disabled after a permission increase needs a look', () => {
  const item = one({ enabled: false, disabledReason: 'permissions_increase' });
  assert.equal(item.level, 'review');
  assert.equal(item.enabled, false);
  assert.deepEqual(item.reasons, ['perm_increase']);
});

test('sideloaded and off-store extensions need a look', () => {
  assert.deepEqual(one({ installType: 'sideload' }).reasons, ['sideload']);
  assert.equal(one({ installType: 'sideload' }).level, 'review');
  assert.deepEqual(one({ updateUrl: 'https://updates.example.net/ext.xml' }).reasons, ['not_store']);
  assert.deepEqual(one({ updateUrl: 'http://clients2.google.com/service/update2/crx' }).reasons, ['not_store']);
  assert.deepEqual(one({ updateUrl: 'not a url' }).reasons, ['not_store']);
});

test('store update addresses of Chrome, Edge and Firefox are accepted; no address is not a finding', () => {
  for (const updateUrl of [STORE, 'https://edge.microsoft.com/extensionwebstorebase/v1/crx', 'https://addons.mozilla.org/x', '']) {
    assert.equal(one({ updateUrl }).level, 'ok', updateUrl);
  }
  const { updateUrl: _unused, ...withoutUrl } = ext({});
  assert.equal(auditExtensions([withoutUrl], SELF)[0]!.level, 'ok');
});

test('developer-mode and organisation installs are named but are not alarms', () => {
  assert.equal(one({ installType: 'development', updateUrl: '' }).level, 'note');
  assert.deepEqual(one({ installType: 'development', updateUrl: '' }).reasons, ['dev']);
  // 0.10: loaded from a folder AND able to see every site with cookies or history: the shape malware installers register
  const planted = one({ installType: 'development', updateUrl: '', permissions: ['cookies', 'history', 'storage'], hostPermissions: ['<all_urls>'] });
  assert.equal(planted.level, 'review');
  assert.equal(planted.reasons[0], 'dev_powerful');
  assert.equal(planted.reasons.includes('dev'), false);
  // an unpacked extension that only keeps its own settings, or works on one site, stays a note
  assert.deepEqual([one({ installType: 'development', permissions: ['storage'] }).level, one({ installType: 'development', permissions: ['cookies'], hostPermissions: ['https://intranet.example/*'] }).level], ['note', 'note']);
  const admin = one({ installType: 'admin', updateUrl: 'https://intranet.example/updates.xml' });
  assert.equal(admin.level, 'ok');
  assert.deepEqual(admin.reasons, ['admin']);
});

test('powerful permissions are explained', () => {
  assert.equal(one({ permissions: ['debugger'] }).level, 'review');
  const wide = one({ permissions: ['cookies', 'webRequest', 'clipboardRead', 'history', 'management', 'nativeMessaging', 'proxy'], hostPermissions: ['<all_urls>'] });
  assert.equal(wide.level, 'note');
  assert.deepEqual(wide.reasons, ['native', 'proxy', 'all_sites', 'cookies', 'web_request', 'clipboard', 'management', 'history']);
});

test('cookies and request access count only together with access to every site', () => {
  assert.deepEqual(one({ permissions: ['cookies', 'webRequest'], hostPermissions: ['https://example.com/*'] }).reasons, []);
  for (const host of ['<all_urls>', '*://*/*', 'https://*/*', 'http://*/*']) assert.deepEqual(one({ hostPermissions: [host] }).reasons, ['all_sites'], host);
});

test('themes, apps and SafetyCatch itself are left out; the most notable come first', () => {
  const items = auditExtensions(
    [
      ext({ id: 'theme', name: 'Theme', type: 'theme' }),
      ext({ id: SELF, name: 'SafetyCatch', hostPermissions: ['<all_urls>'] }),
      ext({ id: 'ok2', name: 'Zed' }),
      ext({ id: 'ok1', name: 'Alpha' }),
      ext({ id: 'n', name: 'Wide', hostPermissions: ['<all_urls>'] }),
      ext({ id: 'r', name: 'Side', installType: 'sideload' }),
    ],
    SELF,
  );
  assert.deepEqual(items.map((i) => i.id), ['r', 'n', 'ok1', 'ok2']);
});

test('odd input does not throw and long names are cut', () => {
  const junk = [{ id: 1, name: null }, ext({ name: 'x'.repeat(500) })] as unknown as ExtensionFacts[];
  const items = auditExtensions(junk, SELF);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.name.length, 80);
});

test('every reason and level has a message in every language', () => {
  for (const locale of UI_LOCALES) {
    const catalog = readLocale(locale);
    for (const reason of AUDIT_REASONS) assert.ok(catalog[`audit_r_${reason}`], `${locale} audit_r_${reason}`);
    for (const level of ['review', 'note', 'ok']) assert.ok(catalog[`audit_level_${level}`], `${locale} audit_level_${level}`);
  }
});
