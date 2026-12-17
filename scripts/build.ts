// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// Builds the extension for Chrome/Edge and for Firefox:
//   dist/chrome/, dist/firefox/                     load these as unpacked extensions
//   dist/safetycatch-browser-extension-<version>-<target>.zip  store uploads (no source maps inside)
//   dist/sourcemaps/<target>/                        readable source maps, kept out of the zips

import { build } from 'esbuild';
import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_SIZES, iconPng } from './icons.ts';
import { localeFolders, messagesJson } from './locales.ts';
import { buildManifest, MANAGED_SCHEMA_FILE, managedSchema, TARGETS, type Target } from './manifest.ts';
import { engineTablesSource, TABLES_FILE } from './engine-tables.ts';
import { bundleProblems } from './hygiene.ts';
import { createZip, type ZipEntry } from './zip.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string; name: string };

/**
 * Size limits in bytes. They catch accidents such as the engine being pulled into a per-page script.
 * background.js holds the whole engine with its seven translated catalogues (729 KB with engine 0.1.11, 822 KB with
 * 0.1.18, 900 KB with 0.1.20, 1,003 KB with 0.1.25; the whole Chrome zip is about 420 KB). Per-page scripts keep small limits;
 * content-frame.js went to 36 KB in 0.14.0, when frames started checking their own sign-in forms.
 */
const BUDGETS: Readonly<Record<string, number>> = { 'content-main.js': 12_000, 'content.js': 80_000, 'content-frame.js': 36_000, 'popup.js': 40_000, 'options.js': 40_000, 'download.js': 60_000, 'welcome.js': 40_000, 'background.js': 1_200_000 };

const ENTRIES = {
  background: 'src/background/service-worker.ts',
  // Top frame only: everything, including the warning UI.
  content: 'src/content/isolated.ts',
  'content-main': 'src/content/main-world.ts',
  popup: 'src/pages/popup.ts',
  options: 'src/pages/options.ts',
  download: 'src/pages/download.ts',
  welcome: 'src/pages/welcome.ts',
};

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

async function buildTarget(target: Target): Promise<Array<[string, number]>> {
  const out = join(dist, target);
  mkdirSync(out, { recursive: true });
  const common = {
    absWorkingDir: root,
    outdir: out,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: target === 'chrome' ? ['chrome120'] : ['firefox128'],
    minify: true,
    sourcemap: 'external',
    legalComments: 'none',
    charset: 'utf8',
    logLevel: 'warning',
  } as const;
  await build({ ...common, entryPoints: ENTRIES, define: { __TOP_FRAME__: 'true' } });
  // Every frame: the copy, paste and AI-paste guards without the UI and the top-frame checks
  // (see src/content/frame.ts). Built separately because __TOP_FRAME__ differs.
  await build({ ...common, entryPoints: { 'content-frame': 'src/content/frame.ts' }, define: { __TOP_FRAME__: 'false' } });
  const maps = join(dist, 'sourcemaps', target);
  mkdirSync(maps, { recursive: true });
  for (const file of readdirSync(out)) if (file.endsWith('.map')) renameSync(join(out, file), join(maps, file));

  for (const file of ['popup.html', 'options.html', 'download.html', 'welcome.html', 'safetycatch-tokens.css', 'pages.css']) cpSync(join(root, 'src', 'pages', file), join(out, file));
  for (const { folder, locale } of localeFolders()) {
    mkdirSync(join(out, '_locales', folder), { recursive: true });
    writeFileSync(join(out, '_locales', folder, 'messages.json'), `${JSON.stringify(messagesJson(locale), null, 1)}\n`);
  }
  mkdirSync(join(out, 'icons'), { recursive: true });
  for (const size of ICON_SIZES) writeFileSync(join(out, 'icons', `icon-${size}.png`), iconPng(size));
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(buildManifest(target, pkg.version), null, 2)}\n`);
  if (target === 'chrome') writeFileSync(join(out, MANAGED_SCHEMA_FILE), `${JSON.stringify(managedSchema(), null, 2)}\n`);
  cpSync(join(root, 'LICENSE'), join(out, 'LICENSE.txt'));
  cpSync(join(root, 'NOTICE'), join(out, 'NOTICE.txt'));

  const sizes: Array<[string, number]> = [];
  for (const [file, limit] of Object.entries(BUDGETS)) {
    const size = statSync(join(out, file)).size;
    sizes.push([file, size]);
    if (size > limit) throw new Error(`${target}/${file} is ${size} bytes, over its budget of ${limit}. Did the engine get bundled into a page script?`);
    const problems = bundleProblems(readFileSync(join(out, file), 'utf8'));
    if (problems.length > 0) throw new Error(`${target}/${file} contains ${problems.join(', ')}`);
  }

  const entries: ZipEntry[] = walk(out).map((path) => ({ name: relative(out, path).split('\\').join('/'), data: readFileSync(path) }));
  if (entries.some((e) => e.name.endsWith('.map'))) throw new Error('Source maps must not be packaged');
  const zip = createZip(entries);
  const zipName = `${pkg.name}-${pkg.version}-${target}.zip`;
  writeFileSync(join(dist, zipName), zip);
  sizes.push([zipName, zip.length]);
  return sizes;
}

// The content scripts' pre-filter tables come from the linked engine; keep them current.
const tables = engineTablesSource();
if (readFileSync(TABLES_FILE, 'utf8') !== tables) {
  writeFileSync(TABLES_FILE, tables);
  console.log('updated src/shared/engine-tables.ts from the engine');
}

rmSync(dist, { recursive: true, force: true });
for (const target of TARGETS) {
  const sizes = await buildTarget(target);
  console.log(`\n${target}`);
  for (const [file, size] of sizes) console.log(`  ${file.padEnd(44)} ${(size / 1024).toFixed(1).padStart(8)} KB`);
}
console.log(`\nBuilt ${pkg.name} ${pkg.version} into dist/ (unpacked folders and zip files).`);
