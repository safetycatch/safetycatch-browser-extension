# Roadmap

Where safetycatch-browser-extension goes after 0.1.0. Order within a section is the intended order of work. Nothing here is a promise.

## Before a first store release (0.2)

1. **Run and fix the Firefox build.** Walk `docs/MANUAL_TEST.md` in Firefox 128+ and ESR; check `adoptedStyleSheets` in content scripts, the popover top layer, `clipboardWrite` from the content script and the event-page lifecycle. Add Firefox to the smoke test (WebDriver BiDi or `web-ext run`).
2. **False-positive crawl harness.** A script that drives the built extension over a list of popular sites (documentation sites, package registries, code hosts, banks' real sign-in pages, webmail, AI chats) and their copy buttons, and records every warning. Target: **warnings on fewer than 1 % of popular sites**, zero full-page warnings on real brand sign-in pages. Results feed the engine's false-positive corpus. Run it before every release.
3. **Native review of translations**, starting with Spanish, Urdu, Hindi and Arabic. Remove the machine-translation flag per language as it is reviewed.
4. **Accessibility pass** with NVDA, JAWS, VoiceOver and Orca; high-contrast and forced-colours modes; 400 % zoom.
5. **Store submissions**: Chrome Web Store, Microsoft Edge Add-ons, Firefox Add-ons. Screenshots from the test pages, public privacy-policy URL, real Firefox add-on id, trademark check on the name.
6. **Independent security review** of `main-hooks.ts`, the channel and the warning UI.

## Closing known gaps

- **Clipboard-change check, next steps.** 0.9.0 uses the browser's `clipboardchange` event as the last line of defence behind the hooks (hooking the frame insertion points was tried and dropped: see the changelog). Still open: run it by hand in ordinary (not headless) Chrome and Edge with a second program and a second window, to confirm that copies made elsewhere are never held against the page; tell the top frame about copies the person makes inside a sub-frame; watch whether Firefox ships the event.
- **Sub-frame coverage in the smoke test.** Since 0.14.0 a cross-origin framed sign-in form is in the smoke test. Still open: holding typing inside that frame is unit-tested only.
- **Sign-in pages without a password box**: email-first flows, passkey prompts, one-time-code pages. (Forms inside open and closed shadow roots are read since 0.10.0.) Sign-in forms inside a frame are judged by the frame's own address since 0.14.0, when the password box gets focus (a password manager that fills without focus is not seen).
- **Password managers and autofill** on look-alike pages: since 0.15.0 a fill without focus (script-made `input`/`change` events, in frames and the top frame) is checked, and on a look-alike page the filled password is taken back out and the full-page warning shown. Still open: Chrome's own autofill, which shows the password but fires no event until the person interacts; a warning before submit.
- **Rich paste.** When the AI-chat guard holds a paste back and then lets it through, re-insert the original rich content instead of plain text; check pasted and dropped files by name and type.
- **Typed secrets.** Optional check of the whole prompt on submit, not only on paste.
- **Download origin.** Use the tab that started the download rather than the active tab; add **ad-click provenance** (was the page reached through a search ad?) to the download verdict using the navigation chain.
- **Download-and-run instructions** in languages other than English; ideally as engine rules rather than an extension-side heuristic.
- **Per-protection trust.** "Trust this site for copy buttons only" instead of all-or-nothing.
- **Settings sync** (optional, `storage.sync`), with the allowlist excluded by default.

## New protections

- **Hidden instructions for AI assistants, next steps** (0.15.0 shipped the first version). Text in pictures (faint text that an assistant reads from a screenshot), `<meta>`, `alt` and `aria-label` values, and more languages for the action words; measure on a crawl of real pages with the hidden-text test (today's measure treats all text of honest pages as if hidden).

- **Fake support numbers inside real brand pages** (engine `url.brand-site-injected-phone`, 0.1.20). The engine already recognises a brand's own search or help address that carries a phone number with "call support" words; the extension checks page addresses only on sign-in pages, so it does not show this yet. Check the address of every top-level navigation that arrives on a brand's official domain with a query string (cheap: the rule needs only the address), and show the warning bar; ideally also mark the number on the page.
- **QR codes inside web pages and webmail.** Find QR images in pages and email bodies, decode them on the device, run the payload through the engine's `analyzeQrPayload`, and badge codes that link a device, start a payment or lead to a sign-in page ("quishing").
- **"EtherHiding" signal.** Ordinary pages that fetch payloads from public blockchain RPC endpoints (`eth_call` to a smart contract, then script injection). Needs a careful, privacy-preserving way to observe requests (`declarativeNetRequest` match counts or a `PerformanceObserver` for resource entries), not `webRequest`.
- **Optional local reputation lists** through `declarativeNetRequest`: license-checked feeds only (no non-commercial data), downloaded only if the person opts in, listed under "Network use", and always as an extra layer under the action-based checks. **Measured on 2026-12-03 and put off:** of 293 hosts on that day's OpenPhish feed, the only two feeds whose licence allows shipping them covered very little: Phishing.Database (MIT, 392,164 active domains, about 11 MB) had 19 (6.5%), the CERT Polska list (128,072 domains) had none. The engine's own link rules flagged 38 (13.0%) with no overlap, so both together reach 57 (19.5%). One snapshot, not a study. A list that size cannot be bundled, so it would need regular downloads, which ends "no network use" for a gain of about 6 points. Worth another look only with a better licensed feed or a compact format (a Bloom filter of 392,164 domains at a 0.1% error rate is about 700 kB).
- **Call-back / family code-word prompt** on payment and one-time-code requests: when a page asks for a bank transfer, gift-card code or one-time code right after arriving from a message, suggest calling the person or organisation back on a known number, or asking for the family code word.
- **Fake support alerts, next steps.** The warning for "your computer is locked, call this number" pages is in. A keyboard lock is seen and undone since 0.9.0. Since 0.15.0 the tab playing sound counts as an extra input and Web Audio alarm loops are held while the full-page warning shows (alarm `<audio>` elements were already paused). Still open: pages that tell the person to install a remote-desktop tool, and a walk through the manual full-screen test in Chrome, Edge and Firefox.
- **Browser-in-the-browser sign-in pop-ups**: a fake window drawn inside the page with a fake address bar. Detect a password box inside an element styled as a window with URL-like text that does not match the page's real address.
- **ConsentFix / "copy the address bar" lures**: warn when a page asks the person to copy a `localhost` or authorisation-code address out of the address bar and paste it back.
- **Clipboard address swapping** (crypto wallet addresses replaced on copy): compare what was selected with what was written when both look like wallet addresses.
- **File-upload and "drag this file here" lures** (FileFix variants that use the file picker's address bar): warn when a page opens a file dialog right after copying text.

- **Extension check, next steps.** A list of extension ids reported as malicious, from a source whose licence allows shipping it, downloaded only on request; a quiet reminder when an installed extension gains permissions (needs the `management` permission all the time, so only as an explicit opt-in).

## Explanations

- **Small on-device model explanations.** Where the browser offers a built-in on-device language model, use it to explain in the person's own language what a blocked command would have done ("downloads a program from ... and runs it hidden"). Strictly local, optional, and never used to decide whether to block.
- **"Why did I see this?"** A page linked from each warning that shows the rules that fired, with the engine's references, and a one-click "report a false alarm" that prepares (but does not send) an issue with rule names only.
- **Learning mode.** A harmless built-in demo of each attack, based on the test pages, so people can see a warning before they meet a real one.

## Engineering

- Reproducible-build check in CI (build twice, compare zip hashes) and signed release artefacts.
- Property-based tests for `decidePaste`, the channel codec and the navigation chain.
- Size and performance budgets in CI from `pnpm run smoke -- --perf`.
- A leaner script for sub-frames (clipboard watcher only) with the warning UI and the top-frame checks loaded only where they are needed, to cut the per-frame start-up cost.
- Work with the engine on its cold start: the page-text analyzer takes a second or more on first use after the worker wakes.
- Safari (WebExtensions on macOS and iOS) feasibility study; mobile Firefox for Android.
- Enterprise policy support (`storage.managed`): force protections on, pre-set trusted sites, hide the "trust this site" control.

## Ideas noted while building 0.1

- The engine could expose two small things that the extension currently works around: the official domain of the brand named in a `url.brand-impersonation` finding, and a redaction mode limited to medium-and-worse findings.
- The same hooks and warning UI could serve a **desktop clipboard guard** hand-off: when the companion desktop tool is installed, tell it which site wrote the clipboard so that it can warn at paste time in the terminal.
- A **"panic clear"** toolbar action that empties the clipboard and closes the tab in one step.
