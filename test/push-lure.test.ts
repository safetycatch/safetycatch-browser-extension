// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// Fake "click Allow" notification prompts (0.3.0): the text patterns, the page-world hook,
// the message from the content script and the background's answer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIsoChannel } from '../src/content/channel-iso.ts';
import { installHooks } from '../src/content/main-hooks.ts';
import { HISTORY_KEY, type HistoryEntry } from '../src/shared/history.ts';
import { parseModel, type WarningModel } from '../src/shared/model.ts';
import { parseContentRequest, type PushReply } from '../src/shared/protocol.ts';
import { hasPushLure } from '../src/shared/push-lure.ts';
import type { UpMessage } from '../src/shared/channel.ts';
import { makeFakeWindow } from './fake-window.ts';
import { from, harness } from './helpers.ts';

const LURES = [
  'Click Allow to verify that you are not a robot',
  'Press "Allow" to watch the video',
  'Tap Allow if you are 18+ to continue',
  'Your file is ready. Click ALLOW to download.',
  'To close this window, click Allow',
  'Allow notifications to continue watching',
  'Haga clic en Permitir para confirmar que no es un robot',
  'Cliquez sur « Autoriser » pour regarder la vidéo',
  'Clique em Permitir para assistir ao vídeo',
  'Klik Izinkan untuk membuktikan bahwa Anda bukan robot',
  'Klicken Sie auf Zulassen, um zu bestätigen, dass Sie kein Roboter sind',
];

const HONEST = [
  'Click Allow all to continue to the site.',
  'We use cookies. Press Allow cookies to continue.',
  'Click Allow to get breaking news alerts from us.',
  'Allow notifications? You can change this later in settings.',
  'Klicken Sie auf Alle zulassen, um fortzufahren.',
  'Our video player needs JavaScript. Press play to watch.',
  'Do not allow strangers to control your computer.',
];

test('lure texts in several languages are recognised', () => {
  for (const text of LURES) assert.equal(hasPushLure(text.toLowerCase()), true, text);
});

test('cookie banners, honest notification offers and ordinary text are not', () => {
  for (const text of HONEST) assert.equal(hasPushLure(text.toLowerCase()), false, text);
});

function hooked() {
  const fake = makeFakeWindow();
  const messages: UpMessage[] = [];
  installHooks(fake.w);
  createIsoChannel(fake.w, (b) => b.fill(7), (m) => messages.push(m));
  return { ...fake, messages };
}

test('hook: a permission request is reported while the choice is open, and still reaches the browser unchanged', async () => {
  const r = hooked();
  assert.equal(await r.w.Notification.requestPermission(), 'default');
  assert.equal(r.notify.requests, 1);
  assert.deepEqual(r.messages.map((m) => m.kind), ['n']);
  assert.equal(await new r.w.PushManager().subscribe(), 'subscription');
  assert.equal(r.notify.subscribes, 1);
  assert.deepEqual(r.messages.map((m) => m.kind), ['n', 'n']);
  assert.equal(r.w.Notification.requestPermission.name, 'requestPermission');
});

test('hook: nothing is reported once the person has decided (no prompt will appear)', async () => {
  const r = hooked();
  for (const state of ['granted', 'denied']) {
    r.notify.permission = state;
    assert.equal(await r.w.Notification.requestPermission(), state);
  }
  assert.equal(r.notify.requests, 2);
  assert.deepEqual(r.messages, []);
});

test('protocol: check-push carries page text only, clipped', () => {
  assert.deepEqual(parseContentRequest({ type: 'check-push', pageText: 'Click Allow', extra: 1 }), { type: 'check-push', pageText: 'Click Allow' });
  assert.equal(parseContentRequest({ type: 'check-push' }), null);
});

const model = (raw: unknown): WarningModel => {
  const m = parseModel(raw);
  assert.ok(m);
  return m;
};

test('background: a lure page gets a banner that says Block, and the warning is in the recent list', async () => {
  const h = harness();
  const reply = (await h.core.handleContent({ type: 'check-push', pageText: 'Loading... Click Allow to verify that you are not a robot' }, from('https://verify-human.example/'))) as PushReply;
  assert.equal(reply.ui, 'banner');
  const m = model(reply.model);
  assert.equal(m.layout, 'banner');
  assert.equal(m.module, 'pushLure');
  assert.equal(m.title, 'Do not press Allow. Choose Block');
  assert.ok(m.sections.some((s) => s.items.some((i) => i.includes('set Notifications to Block'))));
  await h.core.idle();
  const entries = (h.local.data[HISTORY_KEY] ?? []) as HistoryEntry[];
  assert.ok(entries.some((e) => e.m === 'pushLure'));
});

test('background: no lure, a frame, a trusted site or a switched-off protection get nothing', async () => {
  const h = harness();
  const none = async (pageText: string, sender = from('https://news.example/')): Promise<void> => assert.deepEqual(await h.core.handleContent({ type: 'check-push', pageText }, sender), { ui: 'none' }, pageText);
  await none('Click Allow to get breaking news alerts from us.');
  await none('Click Allow to verify that you are not a robot', from('https://verify-human.example/', 1, 3));
  await none('Click Allow to verify that you are not a robot', from('chrome://newtab/'));
  await h.core.handlePage({ type: 'add-trust', pattern: 'verify-human.example', duration: 'hour', scope: 'all' });
  await none('Click Allow to verify that you are not a robot', from('https://verify-human.example/'));
  const off = harness();
  await off.core.handlePage({ type: 'set-module', module: 'pushLure', enabled: false });
  assert.deepEqual(await off.core.handleContent({ type: 'check-push', pageText: 'Click Allow to verify that you are not a robot' }, from('https://verify-human.example/')), { ui: 'none' });
});
