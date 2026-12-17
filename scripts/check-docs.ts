// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// Documentation checks that CI enforces (`pnpm run check:docs`, also part of `pnpm run check`):
//   1. the version in package.json has a heading in CHANGELOG.md ("## [0.16.0]");
//   2. SECURITY.md names the current minor line as supported ("0.16.x");
//   3. every relative link in the repository's Markdown files points to a file or folder that exists
//      inside this repository (each tool is its own GitHub repository, so "../" links break there);
//   4. the README's "**Status:**" line starts with the version in package.json.
// Links to web addresses and in-page anchors are not followed.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'store']);

/** Markdown files of the repository (root and docs/, recursively, without build output). */
export function markdownFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name));
      } else if (e.name.endsWith('.md')) out.push(path.join(dir, e.name));
    }
  };
  walk(root);
  return out;
}

/** Relative link targets in Markdown text, outside fenced code blocks and inline code. */
export function relativeLinks(markdown: string): string[] {
  const text = markdown.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  const out: string[] = [];
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const target = m[1] as string;
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue;
    out.push(target);
  }
  return out;
}

/** The version at the start of the README's "**Status:**" line, or null when there is none. */
export function readmeStatusVersion(readme: string): string | null {
  const m = /^- \*\*Status:\*\*\s*v?(\d+\.\d+\.\d+)/m.exec(readme) ?? /^\*\*Status:\*\*\s*v?(\d+\.\d+\.\d+)/m.exec(readme);
  return m ? (m[1] as string) : null;
}

/** Problems found in one repository; an empty list means the docs pass. */
export function docProblems(root: string): string[] {
  const problems: string[] = [];
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
  const [major, minor] = pkg.version.split('.');
  const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  if (!changelog.includes(`## [${pkg.version}]`)) problems.push(`CHANGELOG.md has no "## [${pkg.version}]" heading for the version in package.json`);
  const security = readFileSync(path.join(root, 'SECURITY.md'), 'utf8');
  if (!security.includes(`${major}.${minor}.x`)) problems.push(`SECURITY.md does not name ${major}.${minor}.x as supported`);
  const status = readmeStatusVersion(readFileSync(path.join(root, 'README.md'), 'utf8'));
  if (status === null) problems.push('README.md has no "**Status:** <version>" line');
  else if (status !== pkg.version) problems.push(`README.md says "Status: ${status}" but package.json is ${pkg.version}`);
  for (const file of markdownFiles(root)) {
    for (const link of relativeLinks(readFileSync(file, 'utf8'))) {
      const clean = decodeURIComponent(link.split('#')[0] as string);
      if (clean === '') continue;
      const target = path.resolve(path.dirname(file), clean);
      const rel = path.relative(root, target);
      const where = path.relative(root, file).split(path.sep).join('/');
      if (rel.startsWith('..') || path.isAbsolute(rel)) problems.push(`${where}: link "${link}" leaves the repository`);
      else if (!existsSync(target)) problems.push(`${where}: link "${link}" points to a missing file`);
    }
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const problems = docProblems(root);
  for (const p of problems) console.error(p);
  if (problems.length > 0) process.exit(1);
  console.error('docs: versions and links are consistent');
}
