// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// A very small stand-in for a browser window, just enough to run the clipboard
// hooks (src/content/main-hooks.ts) and the content-script end of their
// channel under `node --test`.
//
// Why a shim at all: the hooks are the security-critical piece that shares a
// JavaScript world with hostile pages. Their logic (handshake, gating a write
// until it is approved, refusing when the channel is cut, restoring removed
// hooks) is worth unit-testing without a browser. No DOM library is used: the
// shim is about a hundred lines of plain classes. Events are Node's own
// `Event`/`CustomEvent`; only the event target is custom, so tests can erase
// all listeners the way `document.open()` does.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

type Listener = (e: Event) => void;

class FakeTarget {
  private listeners = new Map<string, Listener[]>();
  /** What `document.open()` does to a window: every listener is gone. */
  eraseListeners(): void {
    this.listeners.clear();
  }
  listenerCount(type: string): number {
    return this.listeners.get(type)?.length ?? 0;
  }
  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    if (!list.includes(fn)) list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((l) => l !== fn));
  }
  dispatchEvent(e: Event): boolean {
    for (const fn of [...(this.listeners.get(e.type) ?? [])]) fn(e);
    return !e.defaultPrevented;
  }
}

export interface FakeWindow {
  w: Any;
  /** Text that reached the "real" clipboard. */
  written: string[];
  /** execCommand calls that reached the "real" browser. */
  executed: string[];
  /** setData calls that reached the "real" browser. */
  data: Array<[string, string]>;
  document: Any;
  clipboard: Any;
  newItem(text: string, type?: string): Any;
  newDataTransfer(): Any;
  newItemList(): Any;
  target: FakeTarget;
  /** Notification permission state and the calls that reached the "browser". */
  notify: { permission: string; requests: number; subscribes: number };
  /** How often the "browser" was asked to lock the keyboard. */
  keyboard: { locks: number };
  /** 0.14.0: windows opened with window.open (each a fresh fake realm). */
  opened: FakeWindow[];
}

export function makeFakeWindow(): FakeWindow {
  const target = new FakeTarget();
  const w = target as Any;
  const keyboard = { locks: 0 };
  const written: string[] = [];
  const executed: string[] = [];
  const data: Array<[string, string]> = [];

  class ClipboardItem {
    readonly #text: string;
    readonly #type: string;
    constructor(text: string, type: string) {
      this.#text = text;
      this.#type = type;
    }
    get types(): string[] {
      return [this.#type];
    }
    getType(): Promise<Blob> {
      return Promise.resolve(new Blob([this.#text]));
    }
    /** Test-only view of the content, as the "browser" would see it. */
    peek(): string {
      return this.#text;
    }
  }
  class Clipboard {
    writeText(text: string): Promise<void> {
      // As in a browser: called on anything but the clipboard, the function refuses with a rejected promise.
      if (!(this instanceof Clipboard)) return Promise.reject(new TypeError('Illegal invocation'));
      written.push(text);
      return Promise.resolve();
    }
    write(items: Iterable<ClipboardItem>): Promise<void> {
      for (const item of items) written.push(item.peek());
      return Promise.resolve();
    }
    /** The "real" clipboard holds the last text written. */
    readText(): Promise<string> {
      return Promise.resolve(written[written.length - 1] ?? '');
    }
    /** ... or, for read(), a list with one item: that text, or a picture when a test put one there. */
    read(): Promise<ClipboardItem[]> {
      const last = written[written.length - 1];
      if (last === undefined) return Promise.resolve([]);
      return Promise.resolve([last.startsWith('image:') ? new ClipboardItem(last, 'image/png') : new ClipboardItem(last, 'text/plain')]);
    }
  }
  class Selection {
    readonly #text: string;
    constructor(text: string) {
      this.#text = text;
    }
    toString(): string {
      return this.#text;
    }
  }
  class Document {
    selected = '';
    canCopy = true;
    execCommand(command: string): boolean {
      executed.push(command);
      return this.canCopy;
    }
    getSelection(): Selection {
      return new Selection(this.selected);
    }
    get activeElement(): null {
      return null;
    }
    get defaultView(): Any {
      return w;
    }
  }
  class Keyboard {
    lock(): Promise<void> {
      keyboard.locks++;
      return Promise.resolve();
    }
  }
  class DataTransfer {
    setData(format: string, value: string): void {
      data.push([format, value]);
    }
  }
  class DataTransferItemList {
    add(value: unknown, type?: string): void {
      data.push([`items:${String(type)}`, String(value)]);
    }
  }

  const notify = { permission: 'default', requests: 0, subscribes: 0 };
  class Notification {
    static get permission(): string {
      return notify.permission;
    }
    static requestPermission(): Promise<string> {
      notify.requests++;
      return Promise.resolve(notify.permission);
    }
  }
  class PushManager {
    subscribe(): Promise<string> {
      notify.subscribes++;
      return Promise.resolve('subscription');
    }
  }

  Object.assign(w, { Notification, PushManager, Reflect, Object, CustomEvent, Event, EventTarget: FakeTarget, Promise, setTimeout, String, Function, Symbol, WeakSet, Blob, Clipboard, ClipboardItem, Document, Selection, Keyboard, DataTransfer, DataTransferItemList });
  const clipboard = new Clipboard();
  const document = new Document();
  w.navigator = { clipboard, keyboard: new Keyboard() };
  const opened: FakeWindow[] = [];
  w.open = function open(): Any {
    const child = makeFakeWindow();
    opened.push(child);
    return child.w;
  };
  w.document = document;
  return { w, written, executed, data, document, clipboard, newItem: (text, type = 'text/plain') => new ClipboardItem(text, type), newDataTransfer: () => new DataTransfer(), newItemList: () => new DataTransferItemList(), target, notify, keyboard, opened };
}
