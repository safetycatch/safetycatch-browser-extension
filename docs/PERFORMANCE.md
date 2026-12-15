# Performance

What the extension costs on every page, in every frame, and every time its service worker wakes. Measured on 2026-11-27 on the development laptop (Intel Core i5-8365U, 16 GB, Windows 11, Node 24.14.0), headless Chrome 157, safetycatch-engine 0.1.2. Other jobs ran on the same PC, so single figures move by a few milliseconds.

## What runs in every frame

| Script | Before | After |
|---|---|---|
| `content-main.js` (page world: clipboard hooks), every frame | 5.1 KB | 5.1 KB |
| `content.js` (isolated world) | 37.6 KB in **every** frame | 39.7 KB in the **top frame only** |
| `content-frame.js` (isolated world), every frame | – | 20.6 KB; in the top frame it only checks that it is the top frame and stops |
| **Per sub-frame** (ad, widget and embed frames) | **42.7 KB** | **25.7 KB (-40 %)** |
| Top frame | 42.7 KB | 65.4 KB of script read, of which 20.6 KB only checks where it is |

The sub-frame script leaves out the warning UI (11 KB), the sign-in, device-code and platform checks, and the platform and sign-in tables. A warning raised in a sub-frame is shown by the top frame through the service worker, which already worked this way for copied commands; now AI-paste prompts in a frame do the same and the top frame returns the button pressed. No permission was added (no `scripting`, no web-accessible resources).

`content.js` grew by about 2 KB because its platform list is now generated from the engine's own table, which is more complete than the old hand-made copy.

## Page-load cost (`pnpm run smoke -- --perf`)

A local page with 1,500 paragraphs and 3 iframes (four frames), median of 15 loads with and without the extension, same session for both:

| | Before | After (two runs) |
|---|---|---|
| Added at `DOMContentLoaded` | +4.9 ms (25.6 → 30.5) | +3.8 ms, +3.4 ms |
| Added at `load` | +17.7 ms (101.5 → 119.2) | +6.8 ms, +6.7 ms |

Earlier runs of the same test on a busier machine (README of 0.1.0) spread from -3 to +47 ms at `load`, so treat single numbers with care; the direction was the same in every after-run. The public yardstick (DebugBear's study of 5,000 extensions) is "under 50 ms of CPU"; the extension stays well inside it.

## Hooking every DOM insertion: measured and dropped (2026-12-11, version 0.9.0)

To hook a new frame before a page can reach it as `window[0]`, a test build wrapped 17 insertion functions (`appendChild`, `insertBefore`, `append`, `insertAdjacentHTML`, `document.write`...) and the `innerHTML` and `outerHTML` setters on eight prototypes, and watched the document for frames the HTML parser adds. `pnpm run smoke -- --load-only` on the same page as above (1,500 paragraphs added with `appendChild`, 3 iframes), headless Chrome 158, median of 15 loads, two rounds each, all in one session on a PC that was busy with other work (so the baseline is about twice the 2026-11-27 figures):

| Build | `DOMContentLoaded` with the extension |
|---|---|
| Neither (what 0.9.0 ships) | 62.8 and 64.8 ms |
| Insertion wrappers only | 74.4 and 72.4 ms |
| Parser watcher only | 75.6 and 60.7 ms (too noisy to call) |
| Both | 77.7 and 81.6 ms |

Without the extension the same page took 41 to 54 ms in those rounds, a spread as large as the effect, so the comparison that counts is between the builds: about 10 ms more for the wrappers and 13 to 19 ms for both. That is three to five times the extension's whole earlier cost on this page, paid on every page for a route that the wrappers still could not close completely. 0.9.0 uses the browser's `clipboardchange` event instead, which adds one event listener and no work during page load.

## What runs at every service-worker wake

Chrome stops the worker after 30 seconds without events and runs `background.js` from the top on the next wake. Evaluating its top level (the bundled engine, the rule tables and the listener wiring) once in a fresh V8 context with a stub `chrome` object, eight times each: **about 26 to 32 ms before and after** (528 KB before, 529 KB after: the sub-frame relay added about 1 KB). The engine's own lazy rule compilation (engine 0.1.1) keeps this low; nothing in this clean-up changed it. The real-browser test reports a warm worker answering in about 4 ms.

## Busy pages and the extension's own CPU (2026-12-11, version 0.5.1)

Page-load figures cannot show the cost of a page that keeps changing, so `--perf` now also opens `perf.html?busy=1` for 20 seconds, three times, with and without the extension. That page mentions a code, a bank, card numbers and toll payments, which wakes the code-relay check, and it rewrites a paragraph twice a second. Besides Chrome's page totals, the run records a sampled CPU profile (100 µs) and adds up the samples whose top frame is extension code.

| Busy page, 20 s, median of 3 | Result |
|---|---|
| Extension's own code (four runs on one day) | 25.4, 28.6, 22.0 and 24.7 ms of CPU, about 0.1 % of one core |
| Where it goes | Mostly the one-time start of the content scripts in the page and its 3 frames (about 1 to 1.5 ms per frame for the clipboard hooks and each isolated script); reading the page text for the code-relay check, about 1.8 ms in total |
| Chrome's page totals ("added" main-thread time) | Ranged from -18 to +121 ms between runs on the same build, so they are reported but not used to judge changes |

Two clean-ups were tried and dropped, because they did not measure faster:

- **Sharing one page-text reading between checks, and ignoring text-only changes.** Own CPU was 24.7 and 22.0 ms against 25.4 and 28.6 ms without it, which is inside the run-to-run spread. The existing per-check limits (at most 40 window scans, 5 code checks and 15 text reads per page) already cap repeat work, and the change would have made the page observer fire on every text edit.
- **Loading only the user's language in the service worker.** The seven translations are 345 KB of the 1,025 KB service-worker script (34 %), but leaving them out did not change its cold start (41.6 to 52.9 ms with them, 45.8 to 75.7 ms without, in fresh processes). The size is in strings, which are cheap to evaluate.

Dead code: `knip` and `tsc --noUnusedLocals --noUnusedParameters` report nothing in this repository (and in the other seven SafetyCatch repositories).

## Reproduce

```sh
pnpm run build               # prints the size of every script
pnpm run smoke -- --perf     # functional checks, the busy-page run with the extension's own CPU, and the page-load comparison
```

## Reading shadow roots (2026-12-15, version 0.10.0)

Asking the browser for an element's shadow root is a call into the extension system for every element. On the busy test page (changes twice a second, 20 seconds, Chrome 158, sampled profile of the extension's own code):

| Build | Extension CPU in 20 s |
| --- | --- |
| 0.9.0 (no shadow roots read) | about 30 ms |
| First version: walk of up to 3,000 elements at most twice a second | 127 to 276 ms |
| 0.10.0: elements that cannot have a root skipped, "no root" believed for 10 s, walk paced to about 1% | about 100 ms |

The measurements were taken while other programs were running on the machine, so they compare builds; they are not exact costs. `pnpm run smoke -- --busy-only` repeats the measurement and lists the most expensive functions.
