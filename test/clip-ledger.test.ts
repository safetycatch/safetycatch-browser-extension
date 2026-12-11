// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANNOUNCE_MS, createClipLedger, LATE_MS } from '../src/shared/clip-ledger.ts';

test('an announced write explains exactly one report from the browser', () => {
  const l = createClipLedger();
  l.announce(1000);
  assert.equal(l.reported(1010), true);
  // a second change right behind it was not announced: something else wrote
  assert.equal(l.reported(1012), false);
  assert.equal(l.settle(), true);
});

test('a report that arrives a moment before its announcement is not held against the page', () => {
  const l = createClipLedger();
  assert.equal(l.reported(1000), false);
  l.announce(1000 + LATE_MS - 50);
  assert.equal(l.settle(), false);
  // and that announcement is used up: it does not explain a later change
  assert.equal(l.reported(1500), false);
  assert.equal(l.settle(), true);
});

test('a report nobody announces is unexplained', () => {
  const l = createClipLedger();
  assert.equal(l.reported(5), false);
  assert.equal(l.settle(), true);
  assert.equal(l.settle(), false); // counted once
});

test('an announcement the browser never confirms goes stale and cannot cover a later hidden write', () => {
  const l = createClipLedger();
  l.announce(1000); // for example a copy the page cancelled
  assert.equal(l.reported(1000 + ANNOUNCE_MS + 1), false);
  assert.equal(l.settle(), true);
});

test('two honest writes in a row are both explained, in either order of arrival', () => {
  const l = createClipLedger();
  l.announce(10);
  l.announce(11);
  assert.equal(l.reported(12), true);
  assert.equal(l.reported(13), true);
  assert.equal(l.reported(20), false);
  assert.equal(l.reported(21), false);
  l.announce(22);
  l.announce(23);
  assert.equal(l.settle(), false);
  assert.equal(l.settle(), false);
});

test('a page cannot bank announcements: old ones expire and only a few are kept', () => {
  const l = createClipLedger();
  for (let i = 0; i < 50; i++) l.announce(100 + i);
  let explained = 0;
  for (let i = 0; i < 50; i++) if (l.reported(200 + i)) explained++;
  assert.equal(explained, 8);
});
