# Family safety and browser policy

SafetyCatch has two settings for a computer you set up for someone else:

- **Someone to ask.** A name, and a phone number if you like, shown on every full-page warning: "Not sure? Ask Sam (07700 900123) before you go on." Nothing is sent to that person; the line only appears on this computer.
- **No "continue anyway".** Full-page warnings (fake sign-in pages, "paste this command" pages, fake support pages, pages that ask for a code meant for someone else, risky sign-in approvals) lose their hold-to-continue button. Leaving the page, or keeping the harmless note SafetyCatch put on the clipboard, still works. Banners are not changed.

Both are on the options page under **Family safety**. Anyone who can open the options page can change them there. To fix them so they cannot be changed, set them through browser policy as described below. This needs administrator rights on the computer.

## Through browser policy (Chrome and Edge)

The extension reads these settings from the browser's policy area (`chrome.storage.managed`). The schema is `managed-schema.json` in the Chrome build:

| Setting | Type | Meaning |
|---|---|---|
| `helper` | text, at most 60 characters | Someone to ask, shown on every full-page warning |
| `strict` | true or false | `true`: no "continue anyway" on full-page warnings |
| `modules` | object of true or false | Switch protections on or off and lock them: `pasteGuard`, `authFlow`, `lookalike`, `platformLure`, `aiPaste`, `downloads`, `supportScam`, `pushLure`, `codeRelay`, `hiddenPrompt` (0.15.0) |

A setting fixed by policy is shown greyed out on the options page with the note "Set through browser policy". Settings the policy leaves out stay the person's own. Removing the policy gives back the person's own choices: the extension never copies policy values into its stored settings.

### Windows (registry)

Find the extension's ID on `chrome://extensions` or `edge://extensions` (turn on Developer mode to see it). Then, as an administrator, create these values; replace `EXTENSION_ID`.

Chrome:

```reg
Windows Registry Editor Version 5.00

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\3rdparty\extensions\EXTENSION_ID\policy]
"helper"="Sam (07700 900123)"
"strict"=dword:00000001
"modules"="{\"pasteGuard\": true, \"codeRelay\": true}"
```

Edge: the same values under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\3rdparty\extensions\EXTENSION_ID\policy`.

Open `chrome://policy` (or `edge://policy`) and press **Reload policies** to check that the browser read them.

### Linux (Chrome)

Put a JSON file in `/etc/opt/chrome/policies/managed/`, for example `safetycatch.json`:

```json
{
  "3rdparty": {
    "extensions": {
      "EXTENSION_ID": { "helper": "Sam (07700 900123)", "strict": true, "modules": { "pasteGuard": true } }
    }
  }
}
```

### macOS and device management

Use a configuration profile for `com.google.Chrome.extensions.EXTENSION_ID` (or the Edge equivalent) with the same keys. Google Admin console, Microsoft Intune and other device-management tools can push the same values to many computers.

## Firefox

The Firefox build does not read browser policy yet. Use the options page there.

## What is tested

Since 0.16.0 the policy also holds where the content script decides on its own: the AI-chat paste switch, and strict mode in the warnings it builds when the service worker does not answer. An imported settings file cannot change a locked field. The settings, the policy reading and the warnings are covered by unit tests (`test/family.test.ts`, `test/audit-0.16.test.ts`): wrong types are ignored, policy values win and are reported as locked, and they are never written into the stored settings. The real-browser test sets both family settings on the options page and checks the warning a code-sharing page gets.

To test the registry path in a real browser, run `pnpm run smoke -- --policy` from an **administrator** terminal. It writes the three values above under `HKEY_LOCAL_MACHINE` for the test build's extension id only, checks that the extension reads and locks them (options page greyed out, the warning names the helper and has no "continue anyway"), then deletes the key and checks that the person's own settings come back. Without administrator rights Windows refuses the write and the check is reported as skipped. It has not yet been run with administrator rights.
