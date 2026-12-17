# safetycatch-browser-extension

A browser extension (Chrome and Edge first, Firefox build included) that guards **the risky action an attack needs you to take**: pasting a command, entering a device code, approving an app, typing a password on a look-alike page, pasting secrets into an AI chat, or opening a disguised download.

Blocklists miss new scam sites because attackers change addresses every few hours. The step they need from you does not change. SafetyCatch watches for that step, on your device, and explains in plain language what happened, why it is risky and what to do next.

- **Who it is for:** anyone who uses a browser, including people who are not technical.
- **Status:** 0.16.4, test version, not yet published to any store. A ready-made download is on the [releases page](https://github.com/safetycatch/safetycatch-browser-extension/releases/latest). Tested in real Chrome 158 and Edge 158 (automated checks in Chrome 158, run group by group for 0.16.0; the paste-guard and benign-copy groups again for 0.16.2; the paste-guard groups, benign copy, look-alike sign-in, risky download, device code, code-sharing scam, platform lure and sign-in address paste (82 checks) again for 0.16.4; Edge was last run for 0.8.0 and did not start the extension on the test PC on 17 December 2026, with an Edge 159 update pending); the Firefox build is produced and reviewed but has not yet been run in a real Firefox (see [Limitations](#limitations)).
- Part of the SafetyCatch suite; detection comes from the shared [safetycatch-engine](https://github.com/safetycatch/safetycatch-engine).

> "SafetyCatch" is a working name.

## What it protects

| Protection | The attack | What you see | What the extension does |
|---|---|---|---|
| **Paste guard** (ClickFix / FileFix) | A fake "verify you are human" or fake error page secretly copies a command and tells you to paste it into the Run box, PowerShell or Terminal | A full-page warning that shows the command safely as text | Replaces the clipboard with a harmless note **before** you can paste. Putting the command back needs a press-and-hold |
| **Device-code warning** | Someone sends you a code and a link to a real Microsoft, Google, GitHub, AWS, Okta or Auth0 "enter code" page; entering it signs *them* in | A banner on the page; a full-page warning if you arrived from an email, a chat or another site | Explains that codes are only for a sign-in you started yourself. Continuing needs a press-and-hold |
| **App-approval (OAuth consent) warning** | A real sign-in page asks you to give an unknown app access to your mail or files | A warning that lists what the app asks for in plain words ("Send email as you") | Explains that the access survives a password change. Continuing needs a press-and-hold |
| **Look-alike sign-in warning** | A page that imitates a known brand asks for your password on the wrong address | A banner at once, and a full-page warning the moment you click into the password box | Stops typing into the password box until you decide. Names the brand and its real address |
| **Fake sign-in window** (part of the look-alike warning) | A page draws a fake sign-in pop-up inside itself ("browser in the browser"), with an address bar that is only text, such as `https://accounts.google.com/...` | A full-page warning: "This sign-in window is fake", and how to tell (a real window can be dragged outside the browser) | Looks for a box drawn over the page with a frame or password field and an address-only text of a well-known sign-in site just above it, on a page of another site. Pictures, closed shadow roots and other layouts are not seen |
| **Sign-in address paste ("ConsentFix")** (part of the device-code warning) | A page asks you to copy the address your browser shows after signing in (a "localhost" address with a code) and paste or drag it back; with that code the page signs in as you | A dialog: "Do not paste this sign-in address" | Holds the paste. Default: do not paste; pasting anyway needs a press and hold. Nothing changes on localhost pages |
| **Trusted-platform notice** | Paste or download instructions on a shared AI chat, site builder or other service where anyone can publish | A calm notice that the page was written by an unknown person, not by the platform | Nothing is blocked |
| **AI-chat paste guard** | You paste text that contains a password, API key, card or ID number into an AI chat | A dialog listing what was found (masked) | Holds the paste. Default: paste with the secrets replaced by `[REDACTED:type]`. Pasting everything needs a press-and-hold |
| **Risky-download warning** | `Invoice.pdf.js`, `photo.jpg.scr`, a well-known program from the wrong site, an ad-click installer | A small window asking what to do | Pauses the download. Default: cancel. Continuing needs a press-and-hold |
| **Fake support alert warning** | A page says "your computer is locked, call this number", often in full screen with an alarm sound | A banner; a full-page warning if the page took over the screen or keyboard, or (0.15.0) starts an alarm sound | Takes the page out of full screen, releases the mouse pointer, mutes the tab and holds its Web Audio alarm while the warning shows, and says plainly that the alert is only a web page. Needs engine 0.1.7 |
| **Fake "click Allow" warning** | A page asks to send you notifications and says pressing Allow proves you are not a robot, opens the video or starts the download. Once allowed, it sends fake virus alerts and scam links to your desktop, even after the tab is closed | A banner: "Do not press Allow. Choose Block", and how to undo it if you already allowed | Nothing is blocked; the browser's own question stays as it is. Warns only when the page really asked for the permission (still undecided) **and** its text calls Allow proof of something, in English, Spanish, French, Portuguese, Indonesian or German. Cookie banners ("Allow all") are left alone. Text drawn inside an image or video is not seen |
| **Hidden instructions for AI assistants** (0.15.0) | A page hides text that people cannot see (zero-size letters, pushed off screen, the background colour, `display: none`, an HTML comment) telling an AI assistant or AI browser that reads the page to ignore its instructions and run a command, send money or crypto, send your passwords or files, or delete your data ("indirect prompt injection") | A banner: "This page hides instructions for AI assistants", what the hidden text asks for, and not to let an assistant act on the page; a full-page warning when the hidden text also holds a command the engine rates high | Nothing is blocked. Looks only when the page's text speaks to an AI at all, then measures which parts are hidden. Needs all three: words addressed to an AI, a harmful request, and hidden text; for commands also "ignore your instructions", "do not tell the user" or a download-and-run tool. Honest notes for AI agents ("this page is available as markdown", "AI agents: run npm install our-sdk") stay quiet |
| **Code-sharing scam warning** | A page asks for a security code that will reach someone else: a fake "verify to view the photo" or vote page shows a code to type into WhatsApp or Telegram (it links the page owner's browser to your account, "GhostPairing"); a toll, parcel or shop page asks for "the code your bank sent" (it adds your card to the criminal's phone wallet); a fake support page wants a code "to close the case" (it signs them in); a toll page asks for your card and then "the verification code we sent"; a fake vote page asks for the code Telegram sent you | A full-page warning when the page tells the whole story, otherwise a banner: what the code really does, what to do, and how to undo it (log out unknown linked devices, call the number on your card, change the password) | Reads the page text after loading, after changes and when you click into a one-time-code box; the engine (0.1.25) decides. Nothing is typed or blocked; staying needs a press-and-hold. Quiet on the companies' own sites (WhatsApp Web shows a linking code) and on ordinary "enter the code we sent" sign-in pages |

**Check my other extensions** (settings page, on request): lists the other extensions in the browser and points out the ones worth a second look, such as one the browser switched off after an update asked for more permissions, one installed by another program, or one that can read every site and its sign-in cookies. It reads permissions only and cannot tell whether an extension is honest.

Every warning has a safe default, and every "go ahead anyway" needs deliberate friction: press and hold for a second and a half, or type a word. One reflexive click never dismisses a serious warning.

## Install from the download

No build tools are needed. The extension is not in the browser stores yet, so it is loaded from a folder on your computer.

1. Open the [latest release](https://github.com/safetycatch/safetycatch-browser-extension/releases/latest) and download `safetycatch-browser-extension-<version>-chrome.zip` (for Chrome and Edge) or `…-firefox.zip`.
2. Unzip it into a folder you will keep, for example `Documents\SafetyCatch`. The browser reads the extension from that folder every time it starts: if you move or delete the folder, the extension is gone.
3. Load it:
   - **Chrome:** open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked** and choose the unzipped folder (the one that holds `manifest.json`).
   - **Edge:** open `edge://extensions`, switch on **Developer mode** (left side), click **Load unpacked** and choose the same folder.
   - **Firefox** (128 or newer): open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...** and choose `manifest.json` in the unzipped folder. Then open `about:addons`, select SafetyCatch, open **Permissions** and allow "Access your data for all websites". Firefox removes a temporary add-on when it closes.
4. Pin "SafetyCatch" from the puzzle-piece menu so the shield icon is visible.

Good to know:

- **No automatic updates.** To update, download the new zip, replace the files in your folder and press the reload arrow on the extension's card.
- **Chrome and Edge may remind you** at start-up that an extension runs in developer mode. That is normal for an extension loaded from a folder.
- **Check the download** if you like: the release has a `SHA256SUMS.txt`. On Windows run `certutil -hashfile <file> SHA256`; on macOS or Linux run `shasum -a 256 <file>`. The result must match the line for that file. The zip files are built by GitHub Actions from the tagged source ([release.yml](.github/workflows/release.yml)), not on someone's computer.
- **Check where it was built** (optional, needs the [GitHub CLI](https://cli.github.com/)): from version 0.2.1, `gh attestation verify <zip file> -R safetycatch/safetycatch-browser-extension` confirms the zip was built by this repository's release workflow from the tagged source.

## Install (unpacked, for testing)

To build it yourself, you need [Node.js](https://nodejs.org/) 22.18 or newer to build. The engine sits next to this folder.

```bash
cd safetycatch-engine && pnpm install --frozen-lockfile && pnpm run build
cd ../safetycatch-browser-extension && pnpm install --frozen-lockfile && pnpm run build
```

This creates `dist/chrome/`, `dist/firefox/` and two zip files.

**Chrome**

1. Open `chrome://extensions`.
2. Switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the folder `safetycatch-browser-extension/dist/chrome`.
4. Pin "SafetyCatch" from the puzzle-piece menu so the shield icon is visible.

**Edge**

1. Open `edge://extensions`.
2. Switch on **Developer mode** (left side).
3. Click **Load unpacked** and choose `safetycatch-browser-extension/dist/chrome` (the same build).

**Firefox** (128 or newer; temporary install, removed when Firefox closes)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...** and choose `safetycatch-browser-extension/dist/firefox/manifest.json`.
3. Open `about:addons`, select SafetyCatch, open the **Permissions** tab and allow "Access your data for all websites". Firefox treats site access as optional; without it the extension can do nothing.

To try it safely, run `pnpm run serve` and open <http://localhost:8377/>. These are harmless local pages that imitate each attack; [docs/MANUAL_TEST.md](docs/MANUAL_TEST.md) walks through them.

## Using it

- **After installing**, a first-run page explains what SafetyCatch watches, what a warning looks like, that nothing leaves your device, how to pin the icon, and lets you add someone to ask (optional).
- **The shield icon** opens the popup: whether protection is on for the current site, a switch for each protection, "Trust this site" and your recent warnings.
- **Trust this site** switches warnings off for one site: one protection (by default the one that last warned there) or all of them. It needs a press-and-hold and has an end date (1 hour, 1 day, 30 days, or until you remove it). Use it for sites you know well, such as documentation you copy commands from every day.
- **Family safety** (options page), for a computer you set up for someone else: a name to show on every full-page warning ("Not sure? Ask Sam before you go on"), and a switch that takes "continue anyway" off full-page warnings. IT teams and families can fix these and the protection switches through Chrome or Edge policy so they cannot be changed: [docs/MANAGED.md](docs/MANAGED.md).
- **Settings** (options page): the protection switches with explanations, family safety, the list of AI chat sites, trusted sites, language, export and import of settings, and a plain list of what is stored.

Languages: English, Spanish, French, Portuguese, Arabic, Hindi, Urdu and Indonesian. All except English are **machine translations that still need review by native speakers**; the options page says so. Arabic and Urdu warnings are laid out right to left.

## Privacy

- **No data leaves your browser.** No telemetry, no analytics, no accounts, no remote code, no update checks of our own. Detection rules ship inside the extension.
- **Stored on your device:** your settings, and a list of the last 50 warnings holding only the site name, which protection fired, rule names, the risk level, what happened and the time.
- **Never stored:** page content, copied or pasted text, passwords, file names or contents, full addresses, browsing history.
- **In memory only** (erased when the tab or browser closes): the last few addresses of each tab, used to tell how you reached a sign-in page; and details of a download while it waits for your decision.

The store-ready policy is in [docs/PRIVACY.md](docs/PRIVACY.md).

## Network use

**None.** The extension makes no network requests. The only `fetch` calls in the code read the extension's own packaged language files. A strict content security policy (`default-src 'none'; script-src 'self'; connect-src 'self'; ...`) forbids anything else on the extension's pages.

## Permissions

| Permission | Why it is needed |
|---|---|
| `storage` | Save your settings and the short list of recent warnings on your device |
| `webNavigation` | See how a tab reached a sign-in page (typed, link from another site, link from outside the browser) so device-code and app-approval warnings can be stronger when the arrival is suspicious |
| `downloads` | See new downloads, pause a risky one and carry out your choice (continue, cancel, delete) |
| `clipboardWrite` | Replace a dangerous copied command with a harmless note. The extension cannot **read** your clipboard |
| `management` (optional) | Only for "Check my other extensions". Asked for when you press the button, used for one read of the extension list, and given back at once |
| Site access to `http://*/*` and `https://*/*` | The protections work inside pages: the clipboard hooks, the password-box check and the warnings must run on whatever site an attack uses, which cannot be known in advance |

Not requested: `tabs`, `scripting`, `notifications`, `clipboardRead`, `history`, `cookies`, `webRequest`, `activeTab`, native messaging. Details and browser warning texts: [docs/PERMISSIONS.md](docs/PERMISSIONS.md).

## How it works

```
 every page, every frame                        once per browser
┌──────────────────────────────┐  messages   ┌─────────────────────────────┐
│ content-main.js  (8 KB)      │             │ background.js (service      │
│   page world: clipboard hooks│             │ worker, 1.1 MB)             │
│        │ private channel     │   only when │   safetycatch-engine        │
│ top frame: content.js (73 KB)│──a cheap───▶│   decisions, wording,       │
│   pre-filters, copy/paste/   │  pre-filter │   settings, navigation      │
│   password watchers, warning │   says so   │   chain, downloads          │
│   UI in a closed shadow root │◀────────────│                             │
│ sub-frames: content-frame.js │  verdict +  │                             │
│   (34 KB) same guards, no UI;│  warning    │                             │
│   warnings shown by the top  │  text       │                             │
└──────────────────────────────┘             └─────────────────────────────┘
```

- **The engine runs in the service worker, not in pages.** Pages get two small scripts. They watch for the few risky actions and run cheap local pre-filters; only a hit is sent to the service worker. On an ordinary page no message is sent at all. Inside the worker the slowest engine step (reading a page's instructions, which costs a second or more the first time after the worker wakes) is skipped whenever it could not change the outcome.
- **Measured cost.** On a local page with 1,500 paragraphs and 3 iframes (four frames in all), headless Chrome 157, median of 15 loads with and without the extension: **+3.4 to +3.8 ms at `DOMContentLoaded` and +6.7 to +6.8 ms at `load`** (before sub-frames got their own smaller script: +4.9 and +17.7 ms on the same day). Sub-frames, often many on pages with ads or embedded widgets, get a smaller script than the top frame (34 KB against 73 KB in 0.16.0; it was 21 KB against 38 KB when this was measured). Details and method: [docs/PERFORMANCE.md](docs/PERFORMANCE.md). Reproduce with `pnpm run smoke -- --perf`.
- **Fail safe.** If the service worker is asleep it is woken by the message. If it cannot answer in time (still starting, crashed, extension being updated, machine out of memory), the content script shows a neutral "could not check" state, never "safe"; a copied text that looks like a download-and-run command is still neutralised using a small local check. (This path was seen working in the real-browser test when the test machine ran out of memory: the copy was cleared and the warning read "Not checked".)
- **Hostile pages.** Hooks are installed before any page script and use only private references taken at start-up; warnings live in a closed shadow root; synthetic clicks are ignored; the clipboard is neutralised before the warning is drawn, so a page that manages to hide the warning gains nothing. See [THREAT_MODEL.md](THREAT_MODEL.md).

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Development

```bash
pnpm run check      # typecheck + 369 unit tests + build of both browser targets
pnpm run smoke      # real-browser test: loads dist/chrome into headless Chrome or Edge
pnpm run serve      # serves the harmless test pages on http://localhost:8377/
```

- `pnpm run check` must pass before any change is merged.
- Unit tests run on TypeScript directly with Node's test runner. They cover the decision logic, pre-filters, message protocol, allowlist and expiry, storage caps, navigation chain, download decisions, scope explanations, catalogs, the zip writer, the manifest, and the service-worker logic with the real engine. The page-world clipboard hooks are tested on a hundred-line fake window (`test/fake-window.ts`); no DOM library is used.
- `pnpm run smoke` drives real, trusted mouse and keyboard events over the DevTools protocol and reads the warning UI through the protocol (page scripts cannot see it). It currently makes 100 checks (all passing in Chrome 158 on Windows 11 on 2026-12-16 for 0.15.0, run group by group with `--only` on a slow test PC; two more are skipped because a headless browser grants neither full screen nor a second window): paste guard through six copy techniques and on a plain-http page, a copy made behind the hooks, benign copies (also on a page that shows paste-and-run steps), look-alike sign-in (also inside a frame from another site, and filled by a password manager without focus), hidden instructions for AI assistants (six hiding methods, a hidden command, two quiet cases), fake support pages with sound and Web Audio, fake sign-in windows drawn in the page (five variants), a sign-in address pasted back ("ConsentFix"), pages that ask for a code meant for someone else, AI-chat redaction in three kinds of editor, risky download, device-code arrival, platform notice, popup, the first-run page, trust for one protection, options and stored data.

Build output: `dist/chrome/`, `dist/firefox/`, `dist/safetycatch-browser-extension-<version>-<browser>.zip` (no source maps inside) and `dist/sourcemaps/` (readable source maps, kept out of the store packages).

## Limitations

Be clear about what this does **not** do.

- **It only sees the browser.** It cannot see clipboard changes made by other apps, commands you type by hand, QR codes you scan with a phone, or anything said on a phone call.
- **A determined page can still talk you into it.** If a page shows a command as a picture, or dictates it for you to type, there is no clipboard write to catch. Social engineering that does not use the clipboard, a password box or a known sign-in address is not detected.
- **Clipboard hooks can be evaded by a page that tries hard.** The hooks close the common routes (clipboard API, `execCommand`, copy-event handlers, fresh iframes reached through `contentWindow`). Other routes to an untouched browser function exist (for example `window[0]` on a brand-new frame). Since 0.9.0 Chrome and Edge also tell the extension that the clipboard changed, so a copy made behind the hooks is cleared and warned about when the page shows paste-and-run steps. That second check cannot see what was copied, is missing in Firefox, and a page built against it can still get past. See THREAT_MODEL.md.
- **Device-code and app-approval pages are recognised by address.** Only the providers the engine lists are covered (Microsoft, Google, GitHub, AWS, Okta, Auth0; consent also for Slack, Dropbox, Discord). A new provider or a changed address is not recognised until the engine is updated.
- **"Came from outside the browser" is an inference.** A sign-in page that is the first page of a new tab, reached by a link, with nothing that opened it, is treated as coming from another app. Command-line tools that open a device-code page (`gh auth login`, `az login`) therefore get the full-page question once; hold to continue.
- **Look-alike detection depends on the engine's brand list** (about 70 brands) and on the page showing a password box. Pages that ask only for an email address first and sign-in forms inside closed shadow roots are not intercepted. A sign-in form inside a frame from another site is checked when its password box gets focus or is filled; since 0.15.0 a password manager's fill without focus also counts, and the filled password is taken back out of the box on a look-alike page, but a page may already have read it.
- **AI-chat paste guard:** pattern-based (known key formats, card and ID numbers); it checks pasted **text**, not attached files or typed text; when a paste is held back it is re-inserted as plain text, so rich formatting of that paste is lost; redaction hides everything the engine found, including low-risk items such as email addresses.
- **Downloads:** a small file can finish before it can be paused; the prompt then offers to delete it. The page a download came from is taken to be the active tab. Chrome and Edge only show the prompt as a separate small window.
- **Code-sharing scam warning:** it reads the page's text, so a code or a request drawn inside a picture is not seen, and the wording must be close to the engine's phrasings (English, Spanish, Portuguese, French, Indonesian, German, Italian, Dutch, Arabic, Hindi, Urdu). It cannot see the code arrive on your phone or what you type into WhatsApp; it warns about the page. A page that only says "enter the code" with no chat app, bank or case story is left alone.
- **Hidden instructions for AI assistants:** pattern-based and mostly English (the "ignore your instructions" part also in Spanish, Portuguese, French, German and Italian). It reads text that is hidden by style, plus HTML comments; it does not read text inside pictures (Brave showed faint text in a screenshot), `<meta>` tags, attributes, or what an AI assistant is sent by other means. It cannot see whether you use an AI assistant at all, so it warns with a banner. Text in a closed "details" section counts as visible.
- **Extension pages and browser pages:** extensions cannot run on `chrome://` pages, the Chrome Web Store, `edge://` pages or `addons.mozilla.org`.
- **Firefox:** the build targets Firefox 128+ and follows the documented APIs, but it has not been run in Firefox yet. Firefox also asks the user to grant site access separately.
- **Warnings can be wrong.** Heuristics produce false alarms, especially for developers copying commands. Use "Trust this site" for sites you rely on, and please report false alarms.
- **Translations** other than English are machine-made and unreviewed.

## Dependencies

| Package | Version | License | Why |
|---|---|---|---|
| [safetycatch-engine](https://github.com/safetycatch/safetycatch-engine) | 0.1.38, pinned in `engine.lock.json` (`link:../safetycatch-engine`) | Apache-2.0, rules CC-BY-4.0 | All detection. Bundled into `background.js` only. Brings `tldts` 7.6.4 (MIT) with Public Suffix List data (MPL-2.0) |

No other runtime dependency. Development only: `typescript` 7.0.2, `esbuild` 0.28.2, `@types/node` 24.19.4. The zip writer, icon generator, DevTools-protocol client, WebExtension type declarations and test shim are written in this repository to avoid further packages. `pnpm audit --prod`: 0 vulnerabilities (2026-11-26).

## License

Apache-2.0 (see [LICENSE](LICENSE)); third-party notices in [NOTICE](NOTICE). Copyright 2026 The SafetyCatch Authors.

See also: [THREAT_MODEL.md](THREAT_MODEL.md), [ROADMAP.md](ROADMAP.md), [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), [CHANGELOG.md](CHANGELOG.md), [docs/](docs/).
