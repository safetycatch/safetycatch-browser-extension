// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Bookkeeping for "the clipboard changed" reports (0.9).
 *
 * The browser tells a focused page THAT the clipboard changed, never what is on it. The content script
 * "announces" every write it knows about: a hooked call that went through, a copy or cut event, its own
 * harmless note. Each report from the browser uses up one announcement. A report with no announcement
 * means something was copied behind the hooks.
 *
 * The two can arrive in either order a few milliseconds apart, so a report without an announcement waits
 * a moment (`settle`) before it counts.
 */

/** An announcement that the browser has not confirmed after this long is dropped. */
export const ANNOUNCE_MS = 3000;
/** How long a report waits for an announcement that is a moment late. */
export const LATE_MS = 250;
const MAX_OPEN = 8;

export interface ClipLedger {
  /** A clipboard write is happening by a route we watch. */
  announce(now: number): void;
  /** The browser reported a change. True when it was announced; false when it now waits for `settle`. */
  reported(now: number): boolean;
  /** Call `LATE_MS` after a `reported` that returned false. True when that change is still unexplained. */
  settle(): boolean;
}

/** A trip into a window the page opened, shorter than this, does not count as "copied elsewhere". */
export const POPUP_TRIP_MS = 3000;

export interface FocusFacts {
  /** The document had focus when the browser reported the change. */
  focused: boolean;
  now: number;
  lastFocus: number;
  lastBlur: number;
  /** The browser's own context menu was opened ("Copy link address"). */
  lastMenu: number;
  /** The page opened a window (window.open). */
  lastPageOpen: number;
}

/**
 * Was an unannounced clipboard change probably made by the person somewhere else (another window or program, or the
 * browser's menu)? Then it is not the page's doing and is left alone.
 *
 * 0.14.0 (round-2 audit C11): a page could open a small window of its own, write the clipboard from there by a route
 * that is not watched, and close it. Coming back to the page looked like "copied in another window". A short trip
 * away (under {@link POPUP_TRIP_MS}) that began within a second of the page opening a window now counts as the
 * page's own write.
 */
export function changedElsewhere(f: FocusFacts): boolean {
  if (f.now - f.lastMenu < 30_000) return true;
  const back = f.now - f.lastFocus < 1000;
  if (f.focused && !back) return false;
  const away = f.lastFocus - f.lastBlur;
  const popupTrip = f.lastPageOpen > 0 && f.lastBlur > 0 && f.lastPageOpen >= f.lastBlur - 1000 && f.lastPageOpen <= f.now && (back ? away >= 0 && away < POPUP_TRIP_MS : f.now - f.lastBlur < POPUP_TRIP_MS);
  return !popupTrip;
}

export function createClipLedger(): ClipLedger {
  const open: number[] = [];
  let waiting = 0;
  const forget = (now: number): void => {
    while (open.length > 0 && now - (open[0] as number) > ANNOUNCE_MS) open.shift();
  };
  return {
    announce(now) {
      forget(now);
      if (waiting > 0) waiting--; // the browser's report came first
      else if (open.length < MAX_OPEN) open.push(now);
    },
    reported(now) {
      forget(now);
      if (open.length > 0) {
        open.shift();
        return true;
      }
      waiting++;
      return false;
    },
    settle() {
      if (waiting === 0) return false;
      waiting--;
      return true;
    },
  };
}
