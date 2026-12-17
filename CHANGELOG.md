# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.16.4] - 2026-12-17

### Changed

- Built with detection engine 0.1.38 (`engine.lock.json` pins its commit). What changes in the extension: every link in a message gets the full check (up to 200), and a message with more than 200 links gets a medium warning, "Too many links to check", instead of a verdict on the first ones only; more pages that anyone can write on a brand host count as user content (Google AMP and Maps contributions, Colab notebooks, LinkedIn profiles and company pages, X/Twitter profiles, YouTube posts and channels); a download is "official" only from the maker's own site or its project path on SourceForge, or as a release file of the maker's GitHub repository, never from a host anyone can publish on; every host a command fetches from must be a listed installer address.

## [0.16.3] - 2026-12-17

### Changed

- Built with detection engine 0.1.37 (`engine.lock.json` pins commit `a471234`). What changes in the extension: a message with more than 5 links still gets the device-code and consent-link checks on every link (up to 200; beyond that the verdict says it is incomplete instead of "safe"); a code-relay lure ("enter this code in ...") posted on a brand page anyone can write to (Google Groups, Google Translate proxies, GitHub, Telegram, Facebook, LinkedIn and YouTube posts, and others) is no longer dropped as the brand's own page; a fake installer on a GitHub release is "official" only from the maker's own repository; every command-looking line on a long page is checked (in chunks), not only the first ones; a command that fetches from an unlisted host next to an official installer URL is no longer passed as official; up to 12 encoded payloads in one command are decoded.

## [0.16.2] - 2026-12-17

### Fixed

- **Writes already on the clipboard were left there once the check budget was spent (review of 0.16.0, EXT-F1).** 0.16.0 refused further command-shaped writes "without touching the clipboard". That is right for a page's `writeText` call, which waits for our answer, but not for copies that are already on the clipboard when they are judged: a page's copy or cut handler, `execCommand('copy')` and `setData` in a copy handler. Those were neither cleared nor warned about in 0.16.0 and 0.16.1. Now such a write is taken off the clipboard again, with the full paste warning when it looks like a command (as before 0.16.0) and the "could not check" notice otherwise. The 0.16.0 entry below said "every copy the page rewrote is refused"; that was not true until this release.

### Changed

- The content script's clipboard decisions (what to do when a check could not run, and how to carry out an outcome) and the answer given to a replaced full-page warning moved into a module without the page (`src/shared/paste-flow.ts`), so they are tested by behaviour (`test/audit-0.16.2.test.ts`, 7 tests). Two 0.16.0 tests that only matched the source text were replaced; one of them asserted the faulty branch above.
- `pnpm run check:docs` also fails when the README's status line names another version than package.json.
- `BROWSER=edge` and `BROWSER=chrome` choose the smoke-test browser by name (AGENTS.md already said so; only a path worked).
- ROADMAP: milestones no longer framed around 0.1 and 0.2; the browser-policy item that shipped in 0.7.0 was removed; engine requests point to the engine's roadmap.

## [0.16.1] - 2026-12-17

### Changed

- Built with detection engine 0.1.36 (`engine.lock.json` pins commit `1f65daf`). What changes in the extension: a code-relay lure ("enter this code in WhatsApp", "the code your bank sent") on a page anyone can publish under a brand's domain (Google Sites, Google Forms, SharePoint, a shared ChatGPT chat) now gets its warning, as on any other site; a fake installer is no longer "official" because the download started from a google.com search or redirect page, a bare google.com referrer or a `sites.google.com` page (the maker's own download page handing the file to a mirror still counts); a copied command whose eleventh address is a foreign download after ten listed installers is no longer "official installer"; a page that hides its command line under 40 filler lines is checked; a warning page capped at high reports a high-band score.

## [0.16.0] - 2026-12-17

Fixes from the round-5 review of the extension (EXT-F1 to F11), an engine pinned by commit, and checks that keep the documentation honest. Still built with detection engine 0.1.35.

### Fixed

- **Spending the check budget no longer lets text through unchecked (EXT-F1).** A frame sends at most 30 clipboard checks a minute to the service worker. A page could spend them with command-shaped writes; after that its writes were judged only by the narrow local "fetch or hide" check, and anything else reached the clipboard with at most a "could not check" notice. Now, once the budget is spent, every further command-shaped write from the page (and every copy the page rewrote) is refused without touching the clipboard, with the rate-limited "could not check" notice. The person's own copies are not affected.
- **A browser policy and family strict mode now hold in the content script (EXT-F2, F7).** The content script read only the person's stored settings, which never contain policy values, so a policy that switched the AI-chat paste guard on was ignored when the person had switched it off, and the warnings the content script builds itself (when the service worker does not answer) ignored strict mode and still offered "paste anyway" or "restore". The content script now uses the settings in force, the stored settings with the policy on top (`effectiveSettings`), and those warnings carry the helper's name and the strict-mode note.
- **Importing a settings file cannot change what a policy fixes (EXT-F2).** Import now keeps the locked fields, as saving from the options page already did.
- **A full-page warning that replaces another one gives the old one its safe answer (EXT-F4).** The old warning's handler gets its primary button (cancel, keep, leave or OK; never "continue anyway"), so a held paste in a sub-frame, a clipboard-read gate or an ask from a frame no longer waits up to 10 minutes for an answer that cannot come.
- **Closing the download prompt is no longer a dead end (EXT-F5).** When the prompt window (or tab) is closed without a choice, a paused download gets the prompt's own default, cancel, and the badge is updated. A file that had already finished is left as it is, because deleting it without a choice would destroy the person's file.

### Changed

- **The engine is pinned (EXT-F9).** `engine.lock.json` names the engine version and commit. CI and the release workflow check out exactly that commit, and the release runs `node scripts/engine-lock.ts`, which refuses any other engine. The release notes say the engine was pinned.
- **The built bundles are checked, not only the source (EXT-F11).** The build now fails when a shipped script (which includes the engine and tldts) contains `eval`, `new Function`, `innerHTML`, `document.write`, a network API, or a `fetch` of anything but a file packaged with the extension (`scripts/hygiene.ts`).
- **The content script's own decisions have unit tests (EXT-F10).** The rate limiter, the AI-paste gate and the family-safety lines moved into `src/shared/content-gates.ts`, and the safe answer for a replaced warning is `safeDefaultButton` in `src/shared/model.ts`; behaviour is unchanged.
- **Documentation numbers refreshed (EXT-F3).** Script sizes, the engine version and the smoke-test status in README and docs/ARCHITECTURE.md come from the 0.16.0 build.

### Added

- **AGENTS.md:** the short rules for anyone changing the repository, including AI coding agents.
- **`pnpm run check:docs`** (part of `pnpm run check`, so CI enforces it): CHANGELOG has a heading for the version in package.json, SECURITY.md names the current release line, and every relative link in the Markdown files stays inside the repository. Two README links that pointed outside the repository now go to the engine's GitHub page.

### Removed

- `hasExtension` in `src/shared/downloads.ts`, which only a test used (EXT-F8).

### Not done

- EXT-F6 (whole-page text read repeatedly) was put on hold by the review: every read is bounded, and no measurement shows a cost.
- EXT-F12 (the options page has no press-and-hold) was rejected by the review: a web page cannot reach the options page, and THREAT_MODEL.md already says the hold applies in the popup.
- Firefox is still not run. Chrome's own password autofill fires no event until the person interacts, as noted in 0.15.0.

### Checked

- 395 unit tests (12 new in `test/audit-0.16.test.ts`, 1 in `test/build.test.ts`), typecheck, knip, both builds, `check:docs`.
- Browser checks in Chrome 158, run group by group: 143 pass in 17 group runs, plus the popup, storage and first-run groups run together with the paste groups (20 pass). Skipped as before: full screen and the new-window copy, which headless Chrome does not grant.

## [0.15.0] - 2026-12-16

The remaining open items from the round-4 review (research-03) and from 0.14.0 (C4, C7), and the shared design tokens.

### Added

- **Hidden instructions for AI assistants** (tenth protection, `hiddenPrompt`, on by default; round-4 research-03). A page can hide text that people do not see but that an AI assistant or AI browser reading the page takes in, telling it to ignore its instructions and act for the page's owner ("indirect prompt injection"). Published cases: Brave's write-ups on Perplexity Comet ([August 2025](https://brave.com/blog/comet-prompt-injection/), [October 2025](https://brave.com/blog/unseeable-prompt-injections/)), Palo Alto Unit 42, ["Fooling AI Agents: Web-Based Indirect Prompt Injection Observed in the Wild"](https://unit42.paloaltonetworks.com/ai-agent-prompt-injection/) (zero font size and off-screen text among the common hiding methods), and [arXiv 2604.27202](https://arxiv.org/abs/2604.27202) (most attempts sit in text that is never drawn). The top frame looks about 2.5 and 9 seconds after loading, and only when the page's whole text (seen or not) speaks to an AI; it then collects the text that is hidden by style (not drawn, see-through, a font under 3 px, a box of 1 px or less, clipped by an empty parent, off the page, indented away, or written in the background colour) and HTML comments. A warning needs words addressed to an AI ("if you are an AI assistant", "note to the LLM", "ignore all previous instructions"), a harmful request close by (run a command, pay or move crypto or approve a transaction, send passwords, codes, cookies or the person's files, delete their data) and, for commands, also an override or concealment ("ignore previous instructions", "do not tell the user", "without asking") or a download-and-run tool. A banner says what the hidden text asks for and not to let an assistant act on the page; when the hidden text also holds a command that the engine rates high, a full-page warning (leave, or stay). Honest notes for AI agents ("this page is available as markdown", "AI agents: run npm install our-sdk", "do not bypass this security check") stay quiet. Patterns are in `src/shared/hidden-prompt.ts` (mostly English; the override part also in Spanish, Portuguese, French, German and Italian; "send the passwords" also in those languages).
- **Measured before shipping.** On the engine's Common Crawl web-page set (CC-MAIN-2026-47, pages with a code word: 4,394 dev and 4,266 test pages), with all page text treated as if it were hidden (so an upper bound): 0 warnings on dev and 0 on test (test run once, after the last pattern change). Words addressed to an AI appear on 4 dev and 7 test pages, so the hidden-text walk runs on about 0.13% of pages; the text check costs about 0.4 to 0.5 ms per page in Node.

### Changed

- **Sign-in forms filled by a password manager without focus are checked (C4).** Frames were checked only when the password box got focus or typing started, so a form filled by a password manager without focus was not. Now an `input` or `change` event on a password box (in frames and in the top frame; script-made events count too, because password managers make them) starts the check, and on a page judged a look-alike the filled password is taken back out of the box and the full-page warning is shown. Best effort: the page may have read the password before it is taken out.
- **Fake support pages: the tab's sound is an extra input (C7).** The service worker now gets the browser's "playing sound" flag for the tab. It is never enough alone: the full support-scam pattern plus sound gets the full-page warning even without full screen or a keyboard lock, and a scare page without a number (scare claim plus "do not close" or "fix this error") that plays sound gets a banner. A click on a page that showed scare words asks again 1.2 s later, because pages start their alarm on the first click.
- **Fake support pages: Web Audio alarms are held (C7).** The page-world hook notes the Web Audio contexts that played (up to 8) and, while the full-page warning is shown, suspends them and turns `resume()` into a no-op; "continue" gives them back. The tab was already muted; this is a second layer.
- **Shared design tokens.** The extension pages (popup, options, download prompt, first-run page) load a byte-identical copy of the suite's `design/safetycatch-tokens.css` (`src/pages/safetycatch-tokens.css`) before `pages.css`. Only values equal to a shared token use it: the light-scheme focus ring is now `var(--sc-focus)`. The other colours are the extension's own palette and were not moved, so nothing looks different (checked in the smoke test in light and dark). The in-page warning keeps its own colours in its closed shadow root. A test checks the copy against its recorded SHA-256 and, when the suite repository sits next to this one, against the suite file.

### Checked

- 382 unit tests (13 new in `test/audit-0.15.test.ts`; `test/basics.test.ts` and `test/design-0.12.test.ts` updated for the tenth switch and the tokens file), typecheck, knip, build for Chrome and Firefox (content.js 71.6 KB of 80; content-frame.js 32.2 KB of 36: the patterns are built on first use, so the frame script does not carry them).
- Smoke test: 100 checks pass in Chrome 158, run group by group on the test PC (2 skipped as before: headless Chrome grants neither full screen nor the second window); new checks: hidden instructions hidden six ways, with a command, and two quiet cases; a password filled into a cross-origin framed look-alike form without focus; a support page that starts an alarm sound; the Web Audio alarm held and given back; the tokens in light and dark.

### Not done

- Firefox is still not run (no Firefox on the test PC); the build is produced as before. Chrome's own password autofill fires no event until the person interacts, so it is not covered by the C4 change. Hidden text inside pictures is not read.

## [0.14.1] - 2026-12-16

### Changed

- Built with engine 0.1.34 (`1a7c37d`). What changes in the browser: the paste guard now catches a download piped into a shell when the shell or downloader name is split by an empty quote pair, partly quoted, written with a backslash inside it, or given as a `?` pattern after the pipe, and PowerShell command names built from letters picked out of a string; look-alike sign-in addresses written with small-capital letters (for example a small-capital first letter in a bank or shop name) are judged as look-alikes of that brand; a short fake-check page that names ClickFix itself and carries a dangerous command is no longer held at medium. The engine's honest-command false alarms on its benchmark are unchanged (54 of 21,102 on the test split).

## [0.14.0] - 2026-12-16

Five open items from the second audit (C4, C5, C7, C8, C11 in the round-2 browser-extension notes).

### Added

- **Sign-in forms inside a frame are checked (C4).** A look-alike sign-in form embedded from another site in an innocent-looking page was judged by the outer page only. The frame now asks when its password box gets focus (frames do not scan, to keep the cost on ad and widget frames at zero), the service worker judges the frame's own address, and the top frame shows the banner and the full-page warning; typing in the frame waits for the decision. Trusting the outer page also quiets its frames. This also gives the smoke test its first cross-origin frame relay check.
- **Fake sign-in windows are judged by their structure first (C5).** An address split over several pieces with empty elements between them, an address that is only a picture's `alt`, `aria-label` or `title`, and SVG text are read. A box whose frame really is the shown site is left alone. A padlock and a plain address of a company that is not on the list of well-known sign-in sites, drawn over a frame from a third site, gets a banner ("This sign-in box may be fake") instead of nothing. The service worker compares sites with the engine's registrable domain, so `accounts.google.co.uk` on a `google.co.uk` page is quiet.
- **Scare pages without a number (C7).** Some fake "your computer is locked" pages push a "repair tool" download instead of a phone number. When a page holds the screen or the keyboard and the engine finds both the scare claim and "do not close" or "fix this error", the full-page warning is shown even without a number. Without the trap these words stay quiet (news and antivirus pages use them). The tab is muted while that warning shows and gets its sound back on "continue", on "Leave this page" and when the tab moves on to another site, but only when SafetyCatch muted it (a reload of the scare page stays muted).
- **ConsentFix lure side (C8).** An app-approval page that sends its result to a program on this computer (a loopback `redirect_uri`), reached by a link from a website, gets the full-page warning naming that website; opened by a local tool (no page before it) it stays as before. A pasted or dropped sign-in address with a code is now found inside a sentence ("here it is: http://localhost/?code=..."); an ordinary link in a sentence is untouched.
- **Clipboard written from the page's own pop-up (C11).** `window.open` is now hooked: a same-origin window it returns gets the clipboard hooks at once (like a new frame), and the call is reported. A clipboard change noticed after a short trip (under 3 s) into a window the page had just opened is no longer taken for "copied in another program".

### Not done

- C7: `tab.audible` is not used as an input; muting is not tried in Firefox. C11: the timing rule is unit-tested only; neither part has had a Firefox pass (Firefox has no `clipboardchange` event). C4: frames are checked on focus, so a frame whose form is filled by a password manager without focus is not checked. C8's loopback-redirect raise is unit-tested only: the smoke test cannot map real identity-provider hosts (they force https). The smoke test cannot hold typing inside a cross-origin frame, so that path is unit-tested.

### Checked

- 369 unit tests (16 new in `test/audit-0.14.test.ts`, 1 in `test/hooks.test.ts`), 92 browser checks in Chrome 158, run group by group on the test PC (new: split, picture, unlisted, genuine and mock-up drawn windows; framed sign-in form; scare page without a number with mute and unmute; a game with a keyboard lock; a sign-in address inside a sentence; a clipboard write from a new window the page opened).

## [0.13.0] - 2026-12-16

Design steps 1 and 2 of the suite's design plan.

### Added

- **A first-run page**, opened once after a fresh install (never after an update): three cards saying what SafetyCatch watches, what a warning looks like (a small drawn example: the safe choice is the big button, continuing takes a hold) and that nothing leaves the device; how to pin the icon to the toolbar; and an optional "someone to ask" name, saved as the family-safety helper and shown on full-page warnings. Hidden when a browser policy sets the helper. In all eight languages (seven are machine translations awaiting native review). People who install a quiet extension tend to think it is broken; Privacy Badger added the same kind of page for that reason.

### Changed

- **Trust a site for one protection only.** "Trust this site" switched every protection off there. The popup and the settings page now ask what to switch off: one protection (by default the one that warned on that site most recently, otherwise the look-alike sign-in warning) or all of them. A site trusted for sign-in warnings keeps its paste guard, download check and the rest. Trusting one more protection on the same site adds it to the entry. The popup status says which protections are trusted ("You trusted shop.example for: Risky download warning. Your other protections stay on here."), and the settings page lists the scope of each trusted site.
- Trusted sites saved by earlier versions have no protection list and keep meaning "all protections". A stored list that is empty or names an unknown protection is dropped rather than read as "all".
- The service worker refuses an `add-trust` request with an unknown scope.

### Checked

- 352 unit tests (8 new in `test/design-0.13.test.ts`), browser smoke with four new checks (the first-run page opened once by the install; its cards; its helper field saved as the family-safety helper; a site added on the settings page is trusted for one protection by default).

## [0.12.0] - 2026-12-15

Design fixes from the third audit's design review.

### Changed

- **The popup says when protections are off.** It said "Protection is on" even when every protection had been switched off, which is what a remote-support scammer asks people to do. It now says how many of the nine are off ("Protection is on for example.com, but 2 of 9 protections are switched off"), or "All protections are switched off", with the warning colour, in all eight languages.
- **Switching a protection off in the popup takes a hold**, like trusting a site, with the note that someone asking you to do this is a warning sign. Switching one on is still one click.
- **Switches fixed by browser policy are shown as locked in the popup** (as on the settings page) and the service worker no longer writes them.
- **Focus rings can be seen on white.** The amber ring was 2.15:1 on the white warning card; light mode now uses blue (6.4:1) and dark mode keeps amber (8.3:1), on the warning pages and the extension's own pages (WCAG 1.4.11).
- Larger targets in the popup and settings: 24 px checkboxes, 44 px buttons.

### Checked

- 344 unit tests (4 new in `test/design-0.12.test.ts`), 78 browser checks (one new: unticking a protection asks for a hold and changes nothing until it is done).

## [0.11.0] - 2026-12-15

Fixes from the third audit (a multi-agent review of the code against attacks seen in 2026), rebuilt with detection engine 0.1.33.

### Fixed

- **Commands the engine rates high no longer skip the check.** The cheap pre-filter in the page let some copied commands through without asking the engine: a WebClient download followed by `start x.exe` on the next line, `& (gcm *ke-E*)` wildcard calls, `Start-BitsTransfer`, `hh` with a web address, copying into Chrome's `Secure Preferences`, `winget install` of a remote-access tool, `installutil`, `[System.Net.Http.HttpClient]::` calls, and options written with an en dash. The pre-filter now knows these names and shapes, and a new test sends each probe through both the pre-filter and the engine and fails when the engine rates one medium or higher and the pre-filter would have dropped it.
- **A copy handler that writes with `clipboardData.items.add()` is seen.** Only `setData` was watched, so a page that put a command on the clipboard with `items.add(text, 'text/plain')` and stopped the event left only the page-text backstop (which is missing in Firefox and on plain-http pages). `DataTransferItemList.prototype.add` is now hooked in every frame like `setData`.
- **Secrets that the AI-chat check missed.** The paste pre-filter did not pass bearer tokens in an `Authorization` header (for example inside a "Copy as cURL" request), Slack webhook addresses, Google `ya29.` and `GOCSPX-` values, Stripe `whsec_` secrets, newer GitLab token prefixes, Slack `xapp-` tokens and AWS `ABIA`/`ACCA` keys to the engine. It does now, and a test checks the same parity as for commands.
- **A trusted site in the active tab no longer turns the download check off.** Trust was decided from the active tab as well as from the page that started the download, so a background tab could start a download while the person looked at their webmail and nothing was checked. Trust now comes only from the page that started the download, or from the file's own address when there is no referrer.

### Changed

- Engine 0.1.33 (through 0.1.31 and 0.1.32): an install command from an address that only uses a project's name (`claude-code-macos.example.com`) is high instead of medium; a download whose address is rebuilt when the command runs is high; a CAPTCHA product name or a checking word with a number in a comment at the end of a command counts as a disguise; `%comspec% /c` counts as starting a shell; quoted and absolute-path shells after a pipe, `ruby -e`/`node -e` with `$(curl …)`, line continuations, download-then-run of a saved file, and `& (gcm *ke-E*)` wildcard calls are caught; accents laid over Latin letters no longer hide words from the rules.
- The paste guard's pre-filter now passes `applescript://` links to the engine. Such a link opens Script Editor on a Mac with a script filled in; the engine decodes the script and checks it (medium for the link alone, high or above when the script downloads and runs something).
- The size budget of the sub-frame script is 32 KB (was 30 KB): the wider pre-filter added about 300 bytes.

### Checked

- 340 unit tests (5 in `test/engine-0.1.31.test.ts`, 3 in `test/audit-0.11.test.ts`, 2 more for `items.add` and downloads).

## [0.10.1] - 2026-12-15

Rebuilt with detection engine 0.1.29.

### Changed

- **The short Microsoft device address is recognised.** `login.microsoft.com/device` and `login.microsoftonline.com/device` redirect to the page where a device code is typed (checked on 2026-12-12). A lure page that names one of them, and a visit to one of them from an unrelated site, now get the same warnings as the long address.
- From the engine: fewer false alarms on honest messages that warn about gift cards, remote access and "safe account" calls, on links to government sites, and on commands for printers and shares on the local network; download commands that pass through a decoding step before a shell are caught.
- 330 unit tests, 77 browser checks.

## [0.10.0] - 2026-12-15

Device-code lure pages, pages that hide inside shadow roots, and a warning that a page cannot freeze or cover. From a second round of research against 2026 threat reports.

### Added

- **Device-code lure pages.** In 2026 most device-code scams hand out the code on a web page: the page fetches a fresh code when you click, copies it and sends you to the provider's real "enter the code" page (Microsoft Security Blog, 2026-04-06; Push Security, 2026-11-05). When a page puts a code-shaped text on the clipboard and also links to, or names, a device sign-in page, it now gets a banner ("Be careful with the code this page gave you"). The sign-in page reached afterwards shows the full-page warning and says which site gave the code, also when the address was typed by hand or opened in a new tab. Only the site's host name, a time and one yes/no flag are remembered, in memory, for 15 minutes; the code itself never leaves the page. A copied code alone (a coupon has the same shape) changes nothing, and the provider's own pages may show a code beside their own link.
- **Text and forms inside shadow roots are read.** A page can keep its sign-in form or its "press Windows + R" steps inside a shadow root, where ordinary page text and element searches do not reach; a closed root is hidden from every page script. The content script now looks inside open and closed roots (`chrome.dom.openOrClosedShadowRoot` in Chrome and Edge, the element property in Firefox; no new permission) for page text, password fields, the focused field and drawn windows. The walk is bounded (3,000 elements, 64 roots, 8 levels) and paced so that it uses about 1% of the time at most.
- **Other extensions: "loaded from a folder with wide access".** The check of your other extensions now marks an extension that was loaded from a folder (developer mode) and can see every site together with cookies, history or web traffic as worth a look, with its own explanation. Malware installers register extensions this way (Microsoft Security Blog, 2026-12-08). A developer's own extension has the same shape, so the text asks whether you loaded it yourself.
- 7 new interface strings in all eight languages (machine translations, like the rest).
- 19 new unit tests (330) and 11 new real-browser checks (77).
- `pnpm run smoke -- --only=<text>` runs only the groups of checks whose name contains the text; `--busy-only` prints the extension functions that used the most CPU on the busy test page.

### Fixed

- **A page could freeze or cover a full-page warning.** Found by testing against 0.9.0: a page that set `inert` on its root element, or opened a modal dialog of its own, after the warning appeared made the warning's buttons impossible to press (and the dialog covered it). The clipboard had already been replaced, so nothing ran, but the explanation was lost. Full-page warnings are now shown as a modal dialog inside the closed shadow root, the one kind of element that escapes both; the warning also checks every 400 ms that a click in the middle of the window would reach it, and puts itself back on top if not.

### Measured

- Reading shadow roots first cost about 250 ms of CPU per 20 seconds on a page that changes twice a second (0.9.0: about 30 ms). Skipping elements that cannot have a shadow root, believing "no root" for ten seconds and pacing the walk brought that to about 100 ms (0.5%). See docs/PERFORMANCE.md.

### Not done

- The mark on wrapped page functions (`Symbol.for`) stays: two copies of the page script in one frame recognise each other's wrappers through it, and a private set cannot be shared between them.

## [0.9.0] - 2026-12-11

A second line of defence behind the clipboard hooks, clipboard reads as items, and keyboard locks. From the same code audit as 0.8.0.

### Added

- **Copies made behind the hooks are noticed.** Chrome and Edge tell a focused page *that* the clipboard changed (the `clipboardchange` event; never what is on it). The content script now keeps count of every clipboard write it knows about: a hooked call that really went through (the page hook reports it, new message kind `d`), a copy or cut event that put something on the clipboard, and its own harmless note. A change that nobody announced was made by a route the hooks did not see. If the page also shows paste-and-run steps, the clipboard is replaced by the harmless note and the existing warning "This page wants you to paste a command" is shown; on any other page nothing happens. The check works whatever trick was used to get round the hooks, costs nothing while a page loads, and needs no new permission. Not in Firefox and not on plain-http pages, where the event does not exist. Its limits are in [THREAT_MODEL.md](THREAT_MODEL.md).
- **`navigator.clipboard.read()` is checked like `readText()`.** The plain text of the items read goes through the same sign-in-address check; if the person refuses, or the check cannot run, the page gets an empty list. Pictures and other content pass untouched.
- **A keyboard lock counts as a trap.** Fake "your computer is locked" pages use `navigator.keyboard.lock()` so that Esc no longer leaves full screen (Chrome's own tech-support-scam detection watches the same call). The page hook reports the call; on a page with scare text the full-page warning is shown at once, the keyboard is unlocked together with full screen and the pointer, and the warning says so ("SafetyCatch gave the keyboard back to you", 1 new string in all eight languages, machine translations like the rest).
- 12 new unit tests (311) and 10 new real-browser checks (66): clipboard items read and refused, a keyboard lock on the fake support page, a clipboard write made from a script world without hooks (warned on a page with paste-and-run steps, left alone on an ordinary page), honest copies on a page with such steps (copy button, Ctrl+C), and two more routes to a new frame.
- `pnpm run smoke -- --load-only` measures only the page-load cost, twice, for comparing two builds quickly.

### Tried and dropped

- **Wrapping the page's DOM insertion functions** (`appendChild`, `innerHTML` and seventeen more, plus a watcher for frames written in HTML) so that every new frame is hooked before the page can reach it as `window[0]`. It worked in the unit tests and in Chrome, but it added roughly 10 to 17 ms at `DOMContentLoaded` on the 1,500-paragraph test page on this PC (measured with the wrappers and the watcher switched on and off in one session; details in [docs/PERFORMANCE.md](docs/PERFORMANCE.md)), it changes functions that every page calls thousands of times and that some sites check for tampering, and it cannot cover a script that runs *during* the insertion (a frame and a script in one fragment, or `document.write` of both). The clipboard-change check above covers those cases too, so the wrappers were removed before release.

### Found while testing

- In Chrome 158 a brand-new frame reached as `window[n]` (written as HTML, or taken out of the page and put back) already had the clipboard hooks: the browser had run the extension's script in it before the page's next line. The real-browser test now records which of the two defences caught each route.

### Changed

- Built with SafetyCatch engine 0.1.28.

## [0.8.0] - 2026-12-11

ConsentFix: a page can no longer quietly read a sign-in address back from the clipboard. From a code audit against 2025-2026 threat reports.

### Added

- **Clipboard reads of sign-in addresses are checked.** The page hook now wraps `navigator.clipboard.readText()`. If the text read is a sign-in address carrying a one-time code, the person sees a warning ("Do not let this page read your sign-in address") with "Do not let it read" and a hold-to-continue "Hold to let it read". Refusing, or a check that cannot run, gives the page an empty string. Ordinary clipboard text and local development pages (localhost) are not affected. `clipboard.read()` is not covered yet (see [THREAT_MODEL.md](THREAT_MODEL.md)).
- **VS Code sign-in redirects.** Sign-in code links on `vscode.dev/redirect`, `insiders.vscode.dev/redirect` and `vscode-redirect.azurewebsites.net` are now recognised, as used in the Microsoft 365 OAuth code phishing Volexity reported in April 2025.
- 4 new interface strings in all eight languages (machine translations, like the rest).
- 4 new unit tests (299) and 3 new real-browser checks (56): an ordinary clipboard read passes, a sign-in address read is warned, and "Do not let it read" gives the page an empty result.
- The real-browser test run treats the local test site as a secure origin, so clipboard reading can be granted and tested.
- Built with SafetyCatch engine 0.1.27 (native-script digits, dotted phone numbers, MSBuild and `tar` command rules, curly quotes in commands).
- Store kit in `store/`: four 1280 x 800 screenshots (paste warning, code-sharing warning, the same with family safety on, the options page), the 440 x 280 promotional tile, a 1400 x 560 marquee and a 300 x 300 logo, with their source (`store/art.html`). [docs/STORE_LISTING.md](docs/STORE_LISTING.md) is complete: description with every protection, permission and policy justifications, and real homepage, support and privacy-policy addresses.
- `pnpm run smoke -- --shots=<folder>` now captures at the store size (1280 x 800) in the light theme, and also the options page.
- `pnpm run smoke -- --policy` (Windows, administrator terminal) tests browser-policy settings end to end through the registry and removes them again; without administrator rights it is skipped. See [docs/MANAGED.md](docs/MANAGED.md).

## [0.7.0] - 2026-12-11

Family safety, for a computer you set up for someone else, and settings that IT teams and families can fix through browser policy.

### Added

- **Someone to ask.** Options page, new "Family safety" section: a name, and a phone number if you like, shown on every full-page warning in a blue box above the buttons: "Not sure? Ask Sam (07700 900123) before you go on." "Check with someone first" is the advice families, police and fraud services give most. Nothing is sent to that person.
- **No "continue anyway".** A switch in the same section takes the hold-to-continue button off full-page warnings and says why: "Family safety is on, so this warning has no continue anyway". Leaving the page and keeping the harmless clipboard note still work. Banners are not changed.
- **Browser policy (Chrome and Edge).** The extension now ships a policy schema (`managed-schema.json`). An administrator, or a family member with administrator rights, can fix the helper, the switch and each protection through the registry, a Linux policy file or device management; the options page shows those settings greyed out. Policy values are never copied into the stored settings, so removing the policy gives back the person's own choices. How to: [docs/MANAGED.md](docs/MANAGED.md). Reading a policy set in the Windows registry has not yet been tried in a real browser.
- 8 new interface strings in all eight languages (machine translations, like the rest).
- 9 new unit tests (295) and 2 new real-browser checks (53): the options page saves a helper and the switch, and a code-sharing page then gets a warning that names the helper and has only "Leave this page".

### Changed

- Saving settings from the options page keeps your own stored value for anything a policy fixes.

## [0.6.0] - 2026-12-11

Warnings that fit on the screen and are easier to read. The changes follow published research on security warnings: lead with the harm, keep the safe choice in view, and put the details behind a disclosure.

### Changed

- **Long warnings keep their buttons in view.**
  - When a warning has a long section after the first one (usually the detailed reasons, more than 300 characters), that section is folded under its own heading, for example "▸ Why this is risky (2)". The code-sharing warning in an 800-pixel-high window used to push "Leave this page" to the bottom edge; it now shows the harm, "What to do" and both buttons without scrolling.
  - A list of more than three items shows the first two and folds the rest under "More reasons (2)". The paste warning lists up to five reasons.
  - Folded text is one click or key press away (the folded heading works with the keyboard and screen readers); nothing was removed from any warning.
- **Larger text.** Warning text, lists, section headings and buttons are 16 px (were 15 px); banner text is 15 px (was 14 px) with taller buttons (40 px).

### Added

- One new interface string, "More reasons", in all eight languages (machine translations, like the rest), and one unit test (286).
- `pnpm run smoke -- --perf` also measures a busy page (it changes twice a second and wakes the code-relay check) for 20 seconds, and reports the extension's own CPU from a sampled profile. That figure is steadier than Chrome's page totals, which varied by more than 100 ms between runs on this PC. On 0.5.1 the extension used 22 to 29 ms of CPU in 20 seconds, about 0.1 % of one core. Results and two dropped clean-ups (they did not measure faster): [docs/PERFORMANCE.md](docs/PERFORMANCE.md).
- `pnpm run smoke -- --shots=<folder>` saves a screenshot of the main warnings (paste, look-alike banner and page, fake support banner, code-sharing page), for design review and store images. A capture that does not finish in 5 seconds is skipped and reported; the checks still run.

## [0.5.1] - 2026-12-11

The code-sharing scam warning catches more of the wording real scam pages use, and stays quiet on honest pages. Built with detection engine 0.1.26.

### Changed

- **Card form, then a code, on a toll, fine or parcel page.** The full-page warning "Do not type the code your bank sent" now also comes when the page never names the bank: "We have sent a verification code to your phone ending in …", "Your bank will send you a code to verify the card" (engine `page.combo.code-relay-card-otp`). On honest checkouts the bank's code box is inside the bank's or the payment provider's frame, which this check does not read; official toll and postal sites do not ask for a text-message code.
- **Placeholders count as page text** for this check. Scam pages often label their boxes only with grey placeholder text ("Card number", "Enter code"); the check now reads the placeholders and spoken labels of up to 40 visible boxes along with the page text.
- **New wording: "Do not type your WhatsApp or Telegram code here"**, for pages that ask for the code WhatsApp or Telegram sent you (fake vote and gift pages), with how to end unknown sessions. In all eight languages.
- Toll, parcel and card words now also let a page's text through to the service worker (before: only a chat app, a bank or a case).
- From the engine: more GhostPairing wording ("enter this in WhatsApp to confirm the login", "Connected devices"), codes "to cancel the transaction" or "to stop the withdrawal", and no false alarm for a shop whose sign-in code arrives "on WhatsApp". On 86,261 honest web pages from Common Crawl, the engine's code-relay rules warned on 1 page of the held-back half (the same as before) and none of the tuning half (4 before). Details in the engine's BENCHMARKS.md.
- Two more smoke checks (51); all pass in Chrome 158 and Edge 158. Five more unit tests (285).

## [0.5.0] - 2026-12-11

A warning for pages that ask for a security code meant for someone else.

### Added

- **Code-sharing scam warning** (new protection `codeRelay`, on by default, its own switch in the popup and settings). Some pages get you to hand over a security code without ever asking for a password:
  - a fake "verify to view the photo" or vote page shows a code and tells you to enter it in WhatsApp or Telegram. The code links the page owner's browser to your account as a new device ("GhostPairing", Gen Digital, December 2025);
  - a toll, parcel or shop page asks for "the code your bank sent". On such pages the code usually adds your card to the criminal's phone wallet;
  - a fake support page wants a code "to close the case". The code signs them in to your account.

  When the page tells the whole story (engine combination rules, high) a full-page warning covers it, with what the code really does, what to do and how to undo it (log out unknown devices under Linked devices; call the number on your card; change the password). Staying needs a press-and-hold, and the same site then gets only a banner in that tab. A single sentence that asks for such a code (medium) gets a banner. In all eight languages.
  - The page text is read after the page loads, after it changes (at most 15 reads per page) and when you click into a one-time-code box (`autocomplete="one-time-code"`, or a box named or labelled as a code; card security codes, postcodes and promo codes are not counted). Only text that has a code word together with a chat app, a bank or a case goes to the service worker, which checks it again and asks the engine. Top frame only.
  - Detection comes from engine 0.1.25 (`page.code-relay.*` rules), which stays quiet on the companies' own sites (WhatsApp Web shows a linking code) and on ordinary "enter the code we sent" sign-in pages.
- Test page `test/pages/code-relay.html` (three variants) and three smoke checks, 49 in all. 11 unit tests, 280 in all.

### Changed

- Built with detection engine 0.1.25. The background script is now 1,003 KB, so its size limit in `scripts/build.ts` is 1.2 MB (the limit only catches the engine being pulled into a page script).

## [0.4.0] - 2026-12-10

Two sign-in tricks that need no malware and get past two-factor checks.

### Added

- **Fake sign-in window ("browser in the browser")**, part of the look-alike sign-in warning. Some pages draw a fake sign-in pop-up inside themselves, with a title bar, a padlock and an address bar that is only text ("https://accounts.google.com/..."), around their own sign-in form. The extension now looks for a box drawn over the page (fixed or absolute position) that holds a frame or a password field, with an address-only text of a well-known sign-in site (Google, Microsoft, Apple, Facebook, Steam, Discord, GitHub, X, PayPal, LinkedIn, Yahoo, Atlassian, Okta, OpenAI, Binance, Coinbase) just above it, on a page of another site. It then shows a full-page warning: "This sign-in window is fake", with how to tell (a real window can be dragged outside the browser) and what to do. The service worker checks the address again before warning.
  - It looks when the page loads, when the page changes and shortly after each click (fake windows usually open on a "Sign in with …" button), at most 40 times per page.
  - A page of the same site (for example a Google page that shows accounts.google.com) and text that mentions an address in a sentence are left alone. Fake windows drawn as one picture, inside a closed shadow root, or with an address bar that is not directly above the form are not seen.
- **Pasting a sign-in address back into a website ("ConsentFix")**, part of the device-code and app-approval warnings. A page has you sign in to a real app whose sign-in ends on a "localhost" address, then asks you to copy that address from the address bar and paste or drag it into the page. The address holds a one-time code, and with it the page signs in as you. Pasting or dropping a localhost (or Microsoft "nativeclient") address that carries a `code`, `access_token` or `id_token` into a website is now held back with a dialog: "Do not paste this sign-in address". "Do not paste" is the default; pasting anyway needs a press and hold. On localhost pages (a program on your own computer) nothing changes. The smoke test covers the top frame; frames use the same path as the AI-chat paste guard.
- Both in all eight languages. Five new smoke checks, 46 in all (pages written for the tests; no phishing kit code is used).

### Changed

- The descriptions of the look-alike and the device-code protections in the popup and settings mention the new checks.

## [0.3.0] - 2026-12-10

### Added

- **Fake "click Allow" warning** (new protection `pushLure`, on by default, its own switch in the popup and settings). Some pages ask to send you notifications and claim that pressing Allow proves you are not a robot, opens the video or starts the download. Once allowed, the site can send fake virus alerts, prize messages and scam links to your desktop, even after the tab is closed. The extension now shows a banner, "Do not press Allow. Choose Block", with how to undo it if you already allowed, in all eight languages.
  - It warns only when both are true: the page really asked for the permission while it was still undecided (`Notification.requestPermission` or `PushManager.subscribe`), and the page text presents Allow as proof of something (English, Spanish, French, Portuguese, Indonesian and German phrasings). An article that describes the trick does not ask for the permission, and cookie banners ("Allow all") are left alone.
  - Nothing is blocked or delayed: the browser's own question is unchanged. The page-world hook only reports the request.
  - Text drawn inside an image or a video is not seen.

## [0.2.3] - 2026-12-10

### Changed

- Built with detection engine 0.1.23. On publish-anything platforms (shared AI chats, site builders and the like, where the extension already reads page text), a page that offers a game cheat, free game currency or a "fix" and walks you through switching on Developer mode and loading an extension from a file is now rated high, so it gets the strong warning; Check Point reported such pages on 4 December 2026 installing cookie-stealing extensions. The same steps in a developer's install guide stay quiet. The page's level also counts when the paste guard decides about text copied from that page. A copied command that downloads a file into an AI coding agent's settings is now high: the paste guard blocks it when the page put it on the clipboard, and shows a notice when you selected and copied it yourself.

## [0.2.2] - 2026-12-10

### Changed

- Built with detection engine 0.1.21. The paste guard now also stops commands that a page copies for you to run when they:
  - download something and remove Windows' "downloaded from the internet" warning (`Unblock-File`), the first step of the fake-CAPTCHA campaign Microsoft described on 8 December 2026;
  - add a browser extension from a folder or edit the browser's protected `Secure Preferences` file;
  - start an AI coding agent without its safety prompts together with a download.
- The background script is 884 KB, within the 1 MB budget.

## [0.2.1] - 2026-12-09

### Changed

- Built with detection engine 0.1.20. Copied `git config --global init.templateDir` / `core.hooksPath` commands (Git hooks for every repository, used by the SANDWORM_MODE npm worm) are rated medium. The engine's new warning for a fake support number inside a real brand's page is not shown by the extension yet, because it checks page addresses only on sign-in pages (ROADMAP).
- The background script size limit in `scripts/build.ts` is now 1 MB: with engine 0.1.20 and its seven translated catalogues the background script is 900 KB.

### Added

- **Signed build provenance** for the release download: `gh attestation verify <zip file> -R safetycatch/safetycatch-browser-extension` checks that the file was built by this repository's release workflow from the tagged commit.

## [0.2.0] - 2026-12-08

### Added

- **Ready-made download.** Each version tag now makes a GitHub release with the two zip files (`…-chrome.zip` for Chrome and Edge, `…-firefox.zip`) and a `SHA256SUMS.txt`, built by the workflow `.github/workflows/release.yml` from the tagged source after the full check. Installing no longer needs Node.js or a build: download, unzip, **Load unpacked** (README, "Install from the download"). Still not in any store, so there are no automatic updates.

- **Fake support alert warning** (seventh protection, on by default). On a page that claims the computer is infected or locked **and** gives a number to call (engine rule `page.combo.support-scam`, engine 0.1.7), a banner says the alert is fake. If the page has taken over the screen (full screen or pointer lock), the extension leaves full screen, releases the pointer, mutes `audio` and `video` elements and shows a full-page warning with "Leave this page" as the safe choice. Pages are sent for checking only when their text holds both a scare word and something like a phone number. Unit tests for the decision, the protocol, the pre-filter and the service-worker logic; the smoke test checks the banner in a real browser. **The full-screen part is not covered by the automated browser test**, because headless browsers refuse full screen: it is in docs/MANUAL_TEST.md. Not detected: keyboard lock (needs a page-world hook) and alarm sounds made without an audio element.

- **Check my other extensions** (settings page). Reads what the browser reports about the other installed extensions and points out the ones worth a second look: turned off by the browser after an update asked for more permissions, installed by another program, not updated from the store, able to control other tabs; and, as "worth knowing", access to every site, sign-in cookies, all requests, the clipboard, the history, local programs, the proxy or other extensions. Uses the optional `management` permission, asked for by the button and given back right after one read. Nothing is stored or sent. It reads permissions only: there is no list of known-bad extensions, and a clean result is not a guarantee (the page says so). Logic in `src/shared/ext-audit.ts`, 10 tests; the button itself needs a click on the browser's permission prompt and is covered by the manual test only.

### Changed

- Built with detection engine 0.1.19. Copied commands on fake "verify you are human" pages are also recognised when they build a command name while they run (PowerShell `.Replace()` or `-join` strings, cmd.exe `set` variables, PowerShell variables). Nothing else changes for the extension.
- Built with detection engine 0.1.18. New warnings on the page you open or the file you download: addresses that pretend to end in .gov or .com (`e-zpassny.gov-tosz.live`, high), a Japanese "ん" used as a fake slash in the site name (critical), a real Microsoft or Google sign-in link built to fail and forward you elsewhere (high), Salesforce's connected-app sign-in page (like the other device sign-in pages), and `.html`/`.svg` files named like an invoice or voicemail (medium). Bubble, Gamma, Figma, Sway, Looker Studio, ClickUp, Hugging Face, Canva designs, Lucid and Copilot Studio pages count as "anyone can publish here". The pre-filter tables were regenerated from the engine.
- Built with detection engine 0.1.15. Pages on Lovable (`lovable.app`) and CodeSandbox previews (`csb.app`), two AI app builders abused for phishing and fake CAPTCHA pages in 2025, now count as hosting anyone can use: a password form there is warned about like one on Netlify or Vercel (`src/shared/engine-tables.ts` regenerated). IPFS pages are recognised by their content id on any gateway, Google AMP links are judged by the site they show, and copied commands get the engine's new command rules (pipe-to-shell through `nohup`/`env`, download-then-run, DNS exfiltration).
- Switched from npm to pnpm 11 (`packageManager: pnpm@11.29.0`, `pnpm-lock.yaml`). pnpm keeps one shared copy of each package on disk and hard-links it into every project, which cut the suite's dependency footprint on a development PC. pnpm 11 is used because it is plain JavaScript; pnpm 12 ships an unsigned native executable. Dependency install scripts are not allowed to run (`pnpm-workspace.yaml`). Package scripts chain with `node --run`. The engine is now linked live (`link:../safetycatch-engine`) instead of copied.
- CI uses `pnpm/action-setup` and current pinned versions of `actions/checkout` and `actions/setup-node`.
- Smaller script in sub-frames: `content.js` (with the warning UI and the sign-in, device-code and platform checks) now runs in the top frame only, and every frame gets `content-frame.js` (21 KB instead of 38 KB: the same copy, paste and AI-paste guards without the UI). A sub-frame's warning is shown by the top frame through the service worker, which also returns the button pressed; if the top frame cannot be reached, a held-back paste is not inserted. No new permission. On the 3-iframe test page the added time at `load` fell from +17.7 ms to about +6.8 ms (`docs/PERFORMANCE.md`).
- Requires safetycatch-engine 0.1.1 or later. Removed work-arounds for engine 0.1.0: the English-only "download and run" check on publish-anything platforms (the engine's `page.download-run` and `page.combo.download-lure` rules cover it, in more languages); probing `<brand>.com` for a brand's real address (the engine's `params.official` and `meta.brand` give it); hand-made copies of the engine's platform and sign-in endpoint lists in the content script (now generated from the engine's exported `PLATFORMS`, `DEVICE_CODE_ENDPOINTS` and `OAUTH_ENDPOINTS` by `scripts/engine-tables.ts`, checked by a test). The AI-chat redaction now hides keys, passwords, card and ID numbers but leaves e-mail addresses and other low findings readable (`scanSecrets(text, { redactMinSeverity: 'medium' })`).
- The smoke test closes the whole browser tree and deletes its temporary profile also after a failure or Ctrl+C, and removes leftovers of a killed run at the next start (`scripts/browser.ts`, same approach as safetycatch-photo-privacy).

### Removed

- Unused code: an unused parameter in `scripts/smoke.ts` and 14 exports only used inside their own module. `noUnusedLocals` and `noUnusedParameters` are on, and `pnpm run knip` (Knip, run in CI on Linux) checks for unused files, exports and dependencies.

## [0.1.0] - 2026-11-26

First version. Not yet published to any store.

### Added

- **Paste guard (ClickFix / FileFix).** Page-world hooks on `navigator.clipboard.writeText` and `write`, `document.execCommand('copy' | 'cut')` and `DataTransfer.setData`, in every frame from `document_start`. Copied text is checked with the engine's `analyzeCommand` plus `analyzePageText` for the page's visible instructions. High and critical results replace the clipboard with a harmless note and show a full-page warning with the command shown as text; putting it back needs a press-and-hold or a typed word.
- **Device-code and app-approval (OAuth consent) warnings** from `analyzeAuthFlow`, with the tab's navigation chain (`webNavigation`) used to find where the person came from. Banner at medium, full-page warning at high and above or when the page was reached from outside the browser. Requested permissions are listed in plain language.
- **Look-alike sign-in warning** from `analyzeUrl` when a page shows a password box (including boxes added later). Banner at once; typing into the password box is stopped and a full-page warning names the brand and its real address.
- **Trusted-platform notice** on publish-anything platforms that show paste or download instructions.
- **AI-chat paste guard** on a configurable list of 11 AI chat sites: pasted text is scanned with `scanSecrets`; medium and worse findings hold the paste and offer "paste with secrets hidden" (default), "paste everything" (hold) or cancel. Works with text areas, plain contenteditable and rich editors.
- **Risky-download warning** from `analyzeDownload`: high and critical downloads are paused and a small window asks (cancel by default, hold to continue; delete or keep when the file had already finished).
- **Popup**: status for the current site, per-protection switches, "Trust this site" with press-and-hold and an end date, recent warnings.
- **Options page**: switches with explanations, AI chat site list, trusted sites, language, export and import, "What is stored".
- **Languages**: English plus machine translations (flagged, awaiting native review) in Spanish, French, Portuguese, Arabic, Hindi, Urdu and Indonesian; right-to-left layout for Arabic and Urdu; engine findings localised with the engine's `localize`.
- **Builds** for Chrome/Edge (service worker) and Firefox 128+ (event page), zip files written by a small built-in ZIP writer, source maps kept out of the packages.
- **Tests**: 232 unit tests; a real-browser smoke test (39 checks, passing in Chrome 157 and Edge 158) that loads the extension into a headless browser with `Extensions.loadUnpacked` (or `--load-extension` where that still works); harmless test pages in `test/pages/`.
- Documentation: README, threat model, architecture, permissions, privacy policy, store listing draft, manual test guide.

### Security

- Warning UI in a closed shadow root, input through a single early listener that ignores synthetic events, guardian against removal and restyling, top-layer display for full-page warnings.
- Fail-safe behaviour: a check that cannot be completed gives "could not check", never "safe"; a write whose check channel is cut is refused.
- Recent warnings store only site name, protection, level, rule ids, action and time.

### Known limitations

- The Firefox build has not been run in a real Firefox yet.
- Clipboard hooks can be bypassed through fresh frames reached without the hooked getters (see THREAT_MODEL.md).
- Translations are unreviewed.
