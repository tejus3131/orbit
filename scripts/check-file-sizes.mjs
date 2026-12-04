#!/usr/bin/env node
// The CI size check (card #137): no route over ROUTE_MAX lines, no
// module over MODULE_MAX. Today's offenders sit in the ALLOW list with
// the size they were at when the check landed — the list only ever
// shrinks:
//   - a listed file GREW → fail (shrink it first);
//   - a NEW offender appears → fail (split it, or justify + allow it);
//   - a listed file dropped under its limit → fail with "shrink the
//     list" (remove the entry — it is fixed).
// Unlisted files under the limits pass. Tests (`*.test.*`, `*.spec.*`)
// and generated files are out of scope.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const ROUTE_MAX = 300;
export const MODULE_MAX = 1_000;

const ROUTES = 'src/routes';
/** Generated output, not source anyone edits or reviews. */
const GENERATED = [/database\.generated\.ts$/, /build-flags\.d\.ts$/];
/** Test files: their size is their coverage, not a review burden. */
const TESTS = [/\.test\.[cm]?[jt]sx?$/, /\.spec\.[cm]?[jt]sx?$/, /^e2e\//];

// file → the size it measured when the check landed (why it is still
// here). Growing an entry needs a justification in the PR — removing a
// fixed one needs none. When a file is split, delete its entry in the
// same PR.
const ALLOW = {
  'src/lib/sync/engine.ts': {
    lines: 1148,
    why: 'the engine core (#137 split the fold/count seams out; the #134 entity-store payload work shrinks it next)',
  },
  'src/lib/board-outbox.ts': {
    lines: 1112,
    why: 'the persisted-outbox controller (#144/#145 semantics); deliberately frozen, not in #137 scope',
  },
  'src/components/board/BoardChat.tsx': {
    lines: 1042,
    why: 'the chat surface; #137 remaining',
  },
  'src/routes/index.tsx': {
    lines: 954,
    why: 'the dashboard; #137 remaining (split in flight on another branch)',
  },
  'src/routes/w/[workspaceId]/members.tsx': {
    lines: 303,
    why: 'the #137 fix landed it at 300; a later preview change grew it past the limit (another branch is editing this page)',
  },
  'src/routes/profile.tsx': {
    lines: 693,
    why: '#137 remaining; #218 added the version footer line',
  },
  'src/routes/w/[workspaceId]/tags/[tagId].tsx': { lines: 627, why: '#137 remaining' },
  'src/routes/w/[workspaceId]/t/[teamId].tsx': { lines: 583, why: '#137 remaining' },
  'src/routes/docs/mcp.tsx': { lines: 532, why: '#137 remaining' },
  'src/routes/search.tsx': { lines: 436, why: '#137 remaining' },
  'src/routes/connection/[tokenId].tsx': { lines: 405, why: '#137 remaining' },
  'src/routes/mcp/authorize.tsx': { lines: 366, why: '#137 remaining' },
  'src/routes/playground/component-registry.tsx': {
    lines: 362,
    why: '#137 remaining',
  },
};

/** The limit a file answers to: routes are the reviewable-PR ceiling. */
export function limitOf(file) {
  return file.startsWith(`${ROUTES}/`) ? ROUTE_MAX : MODULE_MAX;
}

/** True when a file is size-checked at all. */
export function inScope(file) {
  if (!/\.([cm]?[jt]sx?)$/.test(file)) return false;
  if (!file.startsWith('src/') && !file.startsWith('supabase/functions/')) return false;
  return ![...GENERATED, ...TESTS].some((re) => re.test(file));
}

/**
 * Pure evaluation over measured sizes: `files` is file → line count.
 * Returns the failure messages (empty = pass).
 */
export function evaluate(files, allow = ALLOW) {
  const errors = [];
  const limits = Object.entries(files).map(([file, lines]) => ({
    file,
    lines,
    limit: limitOf(file),
  }));

  for (const { file, lines, limit } of limits) {
    if (lines <= limit) continue;
    const entry = allow[file];
    if (!entry) {
      errors.push(
        `${file}: ${lines} lines, over the ${limit}-line limit and not allow-listed — split it (card #137), or add it to the list in scripts/check-file-sizes.mjs with a justification.`,
      );
    } else if (lines > entry.lines) {
      errors.push(
        `${file}: grew from ${entry.lines} to ${lines} lines. The allow-list only shrinks — reduce the file or raise the split with the maintainer.`,
      );
    }
  }

  for (const [file, entry] of Object.entries(allow)) {
    const lines = files[file];
    if (lines === undefined)
      errors.push(
        `${file}: allow-listed but no longer scanned (moved? deleted?) — remove the entry.`,
      );
    else if (lines <= limitOf(file))
      errors.push(
        `${file}: now ${lines} lines, under its ${limitOf(file)}-line limit — fixed! Shrink the list: remove its entry.`,
      );
    else if (lines < entry.lines)
      console.log(
        `  ${file}: ${entry.lines} → ${lines} lines (still over ${limitOf(file)}; consider lowering its entry)`,
      );
  }

  return errors;
}

// --------------------------------------------------------------- CLI entry
function scan() {
  const ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  process.chdir(ROOT);
  // Tracked + untracked-but-not-ignored, minus anything deleted in the
  // working tree — a new file is checked before `git add` (check-docs.mjs's
  // pattern).
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'src', 'supabase/functions'],
    {
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter((f) => f && inScope(f) && existsSync(f));
  const sizes = {};
  for (const rel of files) sizes[rel] = readFileSync(rel, 'utf8').split('\n').length - 1;
  return sizes;
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  const errors = evaluate(scan());
  if (errors.length) {
    console.error(`✗ file-sizes: ${errors.length} problem(s)`);
    for (const e of errors) console.error(`  ${e}`);
    process.exit(1);
  }
  const listed = Object.keys(ALLOW).length;
  const offenders = Object.entries(scan()).filter(([f, n]) => n > limitOf(f)).length;
  console.log(
    `✓ file-sizes (routes ≤ ${ROUTE_MAX}, modules ≤ ${MODULE_MAX}; ${offenders} over, all ${listed} allow-listed)`,
  );
}
