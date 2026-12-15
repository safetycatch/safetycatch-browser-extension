// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Looking inside shadow roots (0.10).
 *
 * A page can put a sign-in form, or its "press Windows + R" steps, inside a shadow root. `innerText` and
 * `querySelector` on the document do not see in there, and for a CLOSED root neither does any page script.
 * Extensions can: Chrome and Edge give content scripts `chrome.dom.openOrClosedShadowRoot(element)`
 * (no permission needed), Firefox gives the element an `openOrClosedShadowRoot` property.
 *
 * Everything here is bounded, because it runs on every page: at most `nodes` elements are looked at,
 * `roots` shadow roots are collected, and roots nested deeper than `depth` are left alone.
 */

export interface DeepCaps {
  nodes: number;
  roots: number;
  depth: number;
}

export const DEEP_CAPS: DeepCaps = { nodes: 3000, roots: 64, depth: 8 };

interface Parent<E> {
  readonly children: ArrayLike<E>;
}

/**
 * The shadow roots under `start`, outermost first. Breadth-first, so one very deep branch cannot use up the
 * whole budget. `skip` leaves an element and everything in it out (our own warning UI).
 */
export function collectRoots<E extends Parent<E>, R extends Parent<E>>(start: Parent<E>, shadowOf: (el: E) => R | null, skip: (el: E) => boolean = () => false, caps: DeepCaps = DEEP_CAPS): R[] {
  const roots: R[] = [];
  const queue: Array<[Parent<E>, number]> = [[start, 0]];
  let seen = 0;
  for (let q = 0; q < queue.length; q++) {
    const [parent, depth] = queue[q] as [Parent<E>, number];
    const kids = parent.children;
    for (let i = 0; i < kids.length; i++) {
      if (seen >= caps.nodes) return roots;
      seen++;
      const el = kids[i] as E;
      if (skip(el)) continue;
      queue.push([el, depth]);
      if (depth >= caps.depth) continue;
      let root: R | null = null;
      try {
        root = shadowOf(el);
      } catch {
        // an element the browser will not answer for
      }
      if (!root) continue;
      roots.push(root);
      if (roots.length >= caps.roots) return roots;
      queue.push([root, depth + 1]);
    }
  }
  return roots;
}

/** The only built-in elements that may carry a shadow root (HTML standard, `attachShadow`); custom elements have a dash in their name. */
const SHADOW_HOSTS = new Set(['article', 'aside', 'blockquote', 'body', 'div', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'main', 'nav', 'p', 'section', 'span']);

/** The shadow root of an element, open or closed, or null. */
export function shadowOf(el: Element): ShadowRoot | null {
  const name = el.localName;
  // Asking the browser costs a call into the extension system for each element: skip the elements that cannot have a root.
  if (typeof name === 'string' && !SHADOW_HOSTS.has(name) && !name.includes('-')) return null;
  try {
    if (typeof chrome !== 'undefined' && chrome.dom && typeof chrome.dom.openOrClosedShadowRoot === 'function') {
      return el instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(el) : el.shadowRoot;
    }
    const firefox = (el as Element & { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot;
    if (firefox !== undefined) return firefox;
  } catch {
    // fall back to what every script can see
  }
  return el.shadowRoot;
}

/** The text people can see in a shadow root (like `innerText`, which a shadow root itself does not have). */
export function rootText(root: ShadowRoot, max: number): string {
  let out = '';
  for (const node of root.childNodes) {
    if (out.length >= max) break;
    let part = '';
    if (node instanceof HTMLElement) {
      if (node.localName === 'style' || node.localName === 'script' || node.localName === 'template') continue;
      part = node.innerText;
    } else if (node.nodeType === 3) {
      part = node.nodeValue ?? '';
    }
    if (part.trim() !== '') out += (out === '' ? '' : '\n') + part;
  }
  return out.length > max ? out.slice(0, max) : out;
}

/** The focused element, looking through open and closed shadow roots. */
export function deepActive(doc: Document): Element | null {
  let el: Element | null = doc.activeElement;
  for (let depth = 0; el && depth < 16; depth++) {
    const inner: Element | null = shadowOf(el)?.activeElement ?? null;
    if (!inner) break;
    el = inner;
  }
  return el;
}

/** The parent element, stepping out of a shadow root to the element that holds it. */
export function parentAcross(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}
