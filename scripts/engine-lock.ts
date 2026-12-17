// Copyright 2026 The SafetyCatch Authors
// SPDX-License-Identifier: Apache-2.0
//
// engine.lock.json names the detection engine this version was tested with: its version and its git commit
// (round-5 review EXT-F9). The extension uses the engine as "link:../safetycatch-engine", so the lockfile pins
// nothing; without this, CI and the release would build with whatever the engine's main branch held that day.
// CI and the release workflow check out exactly this commit, and the release runs
//   node scripts/engine-lock.ts
// which refuses to go on when the engine next to the extension is another version or commit.
// The same file and checks are used by the clipboard guard and the AI-agent guard.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface EngineLock {
  version: string;
  commit: string;
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;

/** Reads and checks engine.lock.json; throws when it is missing or malformed. */
export function readEngineLock(root: string): EngineLock {
  const raw = JSON.parse(readFileSync(path.join(root, 'engine.lock.json'), 'utf8')) as Record<string, unknown>;
  const version = raw['version'];
  const commit = raw['commit'];
  if (typeof version !== 'string' || !VERSION_RE.test(version)) throw new Error('engine.lock.json: "version" must look like 0.1.35');
  if (typeof commit !== 'string' || !COMMIT_RE.test(commit)) throw new Error('engine.lock.json: "commit" must be a full 40-character git commit');
  return { version, commit };
}

/** Compares the engine that is there with the lock. `commit` is null when the engine folder is not a git checkout. */
export function engineMismatch(lock: EngineLock, found: { version: string; commit: string | null }): string[] {
  const problems: string[] = [];
  if (found.version !== lock.version) problems.push(`engine version is ${found.version}, engine.lock.json says ${lock.version}`);
  if (found.commit !== null && found.commit !== lock.commit) problems.push(`engine commit is ${found.commit}, engine.lock.json says ${lock.commit}`);
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const engineDir = path.resolve(root, '..', 'safetycatch-engine');
  const lock = readEngineLock(root);
  const version = (JSON.parse(readFileSync(path.join(engineDir, 'package.json'), 'utf8')) as { version: string }).version;
  let commit: string | null = null;
  try {
    commit = execFileSync('git', ['-C', engineDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    commit = null;
  }
  const problems = engineMismatch(lock, { version, commit });
  if (problems.length > 0) {
    console.error(`${problems.join('; ')}. Test with the new engine, then update engine.lock.json.`);
    process.exit(1);
  }
  console.error(`engine ${lock.version} (${lock.commit}) matches engine.lock.json`);
}
