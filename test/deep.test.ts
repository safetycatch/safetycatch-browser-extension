// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// The bounded walk that finds shadow roots, on plain objects standing in for elements.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectRoots, DEEP_CAPS } from '../src/content/deep.ts';

interface Node {
  name: string;
  children: Node[];
  shadow?: Node;
}
const el = (name: string, children: Node[] = [], shadow?: Node): Node => (shadow ? { name, children, shadow } : { name, children });
const shadowOf = (n: Node): Node | null => n.shadow ?? null;
const names = (roots: Node[]): string[] => roots.map((r) => r.name);

test('finds shadow roots anywhere in the page, outermost first, and roots inside roots', () => {
  const inner = el('root-inner', [el('p')]);
  const outer = el('root-outer', [el('div', [el('x-inner', [], inner)])]);
  const page = el('document', [el('html', [el('body', [el('main', [el('x-login', [], outer)]), el('aside', [], el('root-aside'))])])]);
  // nearest to the top of the page first: the root on <aside> sits one level higher than the one on <x-login>
  assert.deepEqual(names(collectRoots(page, shadowOf)), ['root-aside', 'root-outer', 'root-inner']);
});

test('a page without shadow roots gives nothing', () => {
  assert.deepEqual(collectRoots(el('document', [el('html', [el('body', [el('p'), el('p')])])]), shadowOf), []);
});

test('our own warning is left out, with everything in it', () => {
  const ours = el('safetycatch-host', [el('x-child', [], el('root-inside-ours'))], el('root-ours'));
  const page = el('document', [el('html', [el('body', [ours, el('x-page', [], el('root-page'))])])]);
  assert.deepEqual(names(collectRoots(page, shadowOf, (n) => n === ours)), ['root-page']);
});

test('the walk stops after the set number of elements, however large the page is', () => {
  let asked = 0;
  const wide = el('document', [el('html', Array.from({ length: 10_000 }, (_, i) => el(`e${i}`, [], i === 9_999 ? el('root-late') : undefined)))]);
  const roots = collectRoots(wide, (n: Node) => {
    asked++;
    return shadowOf(n);
  });
  assert.deepEqual(roots, []); // the only root sits past the budget
  assert.ok(asked <= DEEP_CAPS.nodes);
});

test('the number of roots and their nesting depth are capped', () => {
  const many = el('document', [el('html', Array.from({ length: 500 }, (_, i) => el(`x${i}`, [], el(`root${i}`))))]);
  assert.equal(collectRoots(many, shadowOf).length, DEEP_CAPS.roots);
  // a chain of roots, each inside the one before
  let chain = el('root-deepest');
  for (let i = 0; i < 20; i++) chain = el(`root-${i}`, [el('x', [], chain)]);
  const nested = el('document', [el('x-top', [], chain)]);
  assert.equal(collectRoots(nested, shadowOf).length, DEEP_CAPS.depth);
});

test('one very deep branch does not starve the rest of the page', () => {
  let deep = el('leaf');
  for (let i = 0; i < 5_000; i++) deep = el('d', [deep]);
  const page = el('document', [el('html', [deep, el('x-sibling', [], el('root-sibling'))])]);
  assert.deepEqual(names(collectRoots(page, shadowOf)), ['root-sibling']);
});

test('an element the browser refuses to answer for is skipped, not fatal', () => {
  const page = el('document', [el('bad'), el('x-good', [], el('root-good'))]);
  const roots = collectRoots(page, (n: Node) => {
    if (n.name === 'bad') throw new Error('no');
    return shadowOf(n);
  });
  assert.deepEqual(names(roots), ['root-good']);
});
