# AGENTS.md

Rules for anyone changing this repository, including AI coding agents. [CONTRIBUTING.md](CONTRIBUTING.md) has the full reasons; this page is the short list. A change is finished only when its code, tests, documentation and evidence agree.

## Understand first

- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [THREAT_MODEL.md](THREAT_MODEL.md) before a larger change. The extension runs in every page its users visit: security and privacy come first.
- Detection rules live in [safetycatch-engine](https://github.com/safetycatch/safetycatch-engine), not here. The engine is used as `link:../safetycatch-engine` and pinned by commit in [engine.lock.json](engine.lock.json). Change the lock only after the tests and the smoke test pass with the new engine.
- `src/content/main-hooks.ts` shares a JavaScript world with hostile pages. Follow its rules in CONTRIBUTING (private references only, no iterators on page values, no analysis or UI).
- Decisions that can be pure functions go in `src/shared/` with unit tests.

## Commands

```bash
pnpm install --frozen-lockfile              # the engine must be built next to this folder first
node --test --test-concurrency=2 "test/**/*.test.ts"   # unit tests (low-memory machines: keep the concurrency at 2)
pnpm run typecheck
node --run knip                              # unused files, exports, dependencies (never `npx knip`)
pnpm run build                               # dist/chrome, dist/firefox and the zips; fails over a size budget or on a banned API in a bundle
pnpm run check:docs                          # CHANGELOG has the package version, SECURITY.md names the current line, links stay inside the repo
pnpm run check                               # all of the above except knip; CI runs it on Linux and Windows, Node 22 and 24
pnpm run smoke                               # real-browser test in headless Chrome or Edge (BROWSER=edge, BROWSER=chrome or a path)
pnpm run smoke -- --only=<text>              # only the groups whose name contains the text, e.g. --only=paste, --only=sign-in, --only=support
```

On a slow machine run the smoke test group by group with `--only=`. Run only one browser smoke test at a time on one machine. The "popup and storage" and trust checks need warnings from earlier groups: run them together with a warning group. A failure under load must be rerun alone before you believe it.

## Limits the build enforces

- Script size budgets in `scripts/build.ts`: content-main 12 KB, content 80 KB, content-frame 36 KB, background 1.2 MB, pages 40 to 60 KB.
- No `eval`, `new Function`, `innerHTML`, `document.write`, network APIs or remote URLs in `src/` (unit test) and in the built bundles (build and unit test). The only `fetch` reads a catalog packaged with the extension.
- No source maps in the zips. No new permission or network request without an issue first (see CONTRIBUTING).

## Words and languages

- Wording goes in `src/locales/en.json`; every key must exist in all 8 locales with the same `{placeholders}` (`test/i18n.test.ts`). Non-English files keep their `"_note": "machine translation, needs native review"` until a native speaker reviews them.
- Write for a 12-year-old: what happened, why it is risky, what to do.

## Tests and test data

- Every decision branch and every bug fix gets a test that fails without the change.
- Never write a real attack payload to disk: build attack-shaped strings from harmless pieces at run time and use reserved names (`example.test`, `.invalid`). Antivirus quarantines files with realistic payloads.
- Fake secrets are assembled at run time.

## When you change behaviour

- Add a CHANGELOG entry under the new version, and update README, THREAT_MODEL and docs where the behaviour is described.
- Requirements for this extension are listed in the suite's Software Requirements Specification with `EXT-` identifiers. When a requirement is added or changed, update it there with the file and test that implement and verify it.
- Say what was verified and what was not (for example "Firefox not run").

## Releases

- Bump `package.json`, add `## [x.y.z]` to CHANGELOG, update SECURITY.md's supported line, tag `vx.y.z`. The release workflow checks out the pinned engine, refuses any other (`node scripts/engine-lock.ts`), builds, signs the build provenance and attaches the zips.
