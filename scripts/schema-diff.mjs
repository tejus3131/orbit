// schema-diff: the effective-schema review report for migration PRs
// (card #158). Applies the PR's migrations AND the base's migrations to
// the throwaway local stack — two `supabase db reset`s, no credentials,
// nothing remote — dumps each state's schema (every schema the
// migrations touch: public, storage, realtime), and renders the
// difference as one hunk-bounded review body, truncated safely below
// GitHub's 65,536-character comment limit. pr-intel's schema-diff job
// posts it as ONE upserted comment per PR; `pnpm db:schema-diff` prints
// the same markdown locally.
//
// The base is the merge base (never the base branch tip, never the PR
// head): the same diff point the migration guard uses, so a base branch
// that moved mid-PR can't leak merged history into the report. The base
// state is materialized in a TEMPORARY workdir — HEAD's config.toml
// (so the reset resolves the same running stack) plus the base's
// migrations extracted with `git archive` — so the checkout itself is
// never touched and no merged migration is ever read as editable.
//
// A dump, not `supabase db diff`: the report must show old AND new
// (dropped policy text, the previous function body), and the flattened
// differ output shows only the destination state. pg_dump orders
// objects deterministically, so identical states dump byte-identical
// and the unified diff shows only what the PR really changes. Grants
// are included (ACL statements) as are policies, triggers and function
// bodies — the categories a reviewer cannot guess from the SQL file.
//
// Usage: node scripts/schema-diff.mjs [--base <rev>] [--out <file>]
//        [--max-chars <n>]                     (pnpm db:schema-diff)
// Requires: the local stack (`pnpm dev:stack`) and a supabase CLI.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Every schema the migrations create objects in (storage: bucket RLS,
// realtime: channel policies). Platform-managed objects inside them are
// identical across both dumps, so they never appear in the diff.
const SCHEMAS = ['public', 'storage', 'realtime'];

// GitHub rejects comment bodies over 65,536 characters; stay well
// under so the wrapper text and the truncation note always fit.
const DEFAULT_MAX_CHARS = 60_000;

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf-8', ...opts });
const git = (args) => run('git', args).trim();
const log = (msg) => process.stderr.write(`schema-diff: ${msg}\n`);
const fail = (message) => {
  console.error(`schema-diff: ${message}`);
  process.exit(1);
};

/** Merge base with `ref` (a rev the caller trusts); fails closed. */
function resolveBase(explicit) {
  const ref = explicit ?? 'origin/preview';
  let base;
  try {
    base = git(['merge-base', ref, 'HEAD']);
  } catch {
    fail(`cannot resolve ${ref} — run \`git fetch origin\`, or pass --base.`);
  }
  if (!base || !base.trim()) fail(`merge-base with ${ref} resolved empty — refusing to run blind.`);
  return base.trim();
}

/** True when the local stack answers `supabase status`. */
function stackRunning() {
  const r = spawnSync('supabase', ['status'], { encoding: 'utf-8' });
  return r.status === 0;
}

/**
 * A workdir holding the BASE state: HEAD's supabase/config.toml (the
 * reset must resolve the same running stack — the base's own config
 * could predate a stack-shape change) and the base's migrations,
 * extracted straight from git history with `git archive`.
 */
function materializeBase(base) {
  const workdir = mkdtempSync(join(tmpdir(), 'orbit-schema-base-'));
  mkdirSync(join(workdir, 'supabase', 'migrations'), { recursive: true });
  copyFileSync('supabase/config.toml', join(workdir, 'supabase/config.toml'));
  // `git archive` prints the tar to --output; a base with no migrations
  // (the first migration ever) yields an empty archive error — the empty
  // directory created above is already the correct base state then.
  const tarball = join(workdir, 'base-migrations.tar');
  try {
    run('git', ['archive', '--format=tar', `--output=${tarball}`, base, 'supabase/migrations']);
    run('tar', ['-x', '-f', tarball, '-C', workdir]);
  } catch {
    log(`base ${base.slice(0, 8)} has no supabase/migrations — treating it as the empty schema`);
  }
  return workdir;
}

function resetDb(workdir) {
  const args = ['db', 'reset'];
  if (workdir) args.push('--workdir', workdir);
  try {
    execFileSync('supabase', args, { stdio: 'inherit' });
  } catch {
    fail(
      `\`supabase db reset${workdir ? ` --workdir ${workdir}` : ''}\` failed — the report must fail closed, not show a partial diff.`,
    );
  }
}

function dumpSchema(file) {
  try {
    run('supabase', [
      'db',
      'dump',
      '--schema',
      SCHEMAS.join(','),
      '--keep-comments',
      `--file=${file}`,
    ]);
  } catch {
    fail(
      `\`supabase db dump --schema ${SCHEMAS.join(',')}\` failed — refusing to render a partial schema report.`,
    );
  }
  // pg_dump 17 stamps each run with a random \restrict/\unrestrict token
  // (psql-injection hardening). It differs between the two dumps and
  // would surface as a fake change at the top and bottom of every
  // report — blank the two lines; they guard nothing in a review diff.
  const blanked = readFileSync(file, 'utf-8')
    .split('\n')
    .filter((line) => !/^-- \\(?:un)?restrict /.test(line))
    .join('\n');
  writeFileSync(file, blanked);
}

/**
 * Truncate a unified diff at hunk boundaries so it fits the budget;
 * whole hunks only — half a CREATE TABLE is worse than none. The file
 * header lines (`---`/`+++` before the first `@@`) travel as one
 * leading chunk, so they are never counted or dropped as a hunk.
 */
export function truncateDiff(diffBody, budget) {
  if (diffBody.length <= budget) return { body: diffBody, truncated: false, dropped: 0 };
  const chunks = [];
  let current = [];
  for (const line of diffBody.split('\n')) {
    if (line.startsWith('@@')) {
      if (current.length) chunks.push(current);
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.length) chunks.push(current);
  let body = '';
  let i = 0;
  while (i < chunks.length && body.length + chunks[i].join('\n').length + 1 <= budget) {
    body += (body ? '\n' : '') + chunks[i].join('\n');
    i += 1;
  }
  return { body, truncated: true, dropped: chunks.length - i };
}

function render({ base, migrationsAdded, diffBody, maxChars }) {
  const headSha = git(['rev-parse', 'HEAD']);
  const lines = ['## Schema diff', ''];
  lines.push(
    `**${base.slice(0, 8)}** (base) → **${headSha.slice(0, 8)}** (head) · migrations added: ` +
      (migrationsAdded.length
        ? migrationsAdded.map((m) => `\`${m.split('/').pop()}\``).join(', ')
        : 'none'),
  );
  lines.push('');
  if (!diffBody) {
    lines.push(
      'No effective schema change — the added migration(s) change data or nothing at all.',
    );
    lines.push('');
    lines.push(
      "<sub>pr-intel: schema diff report — regenerated on every push from the runner's local stack; no credentials.</sub>",
    );
    return lines.join('\n');
  }
  lines.push(
    'Both states were applied to a throwaway local stack and the schemas dumped ' +
      `(\`${SCHEMAS.join('`, `')}\`): tables, columns, policies, grants, triggers and function ` +
      'signatures/bodies, old and new side by side.',
  );
  lines.push('');
  const budget = maxChars - lines.join('\n').length - 400; // wrapper + truncation note
  const { body, truncated, dropped } = truncateDiff(diffBody, budget);
  lines.push('```diff');
  lines.push(body);
  lines.push('```');
  if (truncated) {
    lines.push('');
    lines.push(
      `⚠️ ${dropped} diff hunk(s) truncated to fit a comment — run \`pnpm db:schema-diff\` locally for the full diff.`,
    );
  }
  lines.push('');
  lines.push(
    "<sub>pr-intel: schema diff report — regenerated on every push from the runner's local stack; no credentials.</sub>",
  );
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? undefined : args[i + 1];
  };
  const maxChars = Number(flag('max-chars')) || DEFAULT_MAX_CHARS;
  const base = resolveBase(flag('base'));
  log(`base ${base.slice(0, 8)}; head ${git(['rev-parse', '--short', 'HEAD'])}`);

  // Added migrations, the same set the migration guard diffs —
  // committed since the merge base, plus untracked files so the check
  // runs before `git add`, like check-migrations. None added: nothing
  // to diff (CI gates on this before the stack; local exits here too).
  const migrationsAdded = git([
    'diff',
    '--name-only',
    '--diff-filter=A',
    base,
    'HEAD',
    '--',
    'supabase/migrations/',
  ])
    .split('\n')
    .filter(Boolean);
  const untracked = git([
    'ls-files',
    '--others',
    '--exclude-standard',
    '--',
    'supabase/migrations/',
  ])
    .split('\n')
    .filter(Boolean);
  migrationsAdded.push(...untracked);
  if (migrationsAdded.length === 0) {
    log('no migrations added since the base — nothing to diff');
    return;
  }
  if (!stackRunning())
    fail('the local Supabase stack is not running — start it with `pnpm dev:stack` first.');

  const workdir = materializeBase(base);
  try {
    const baseDump = join(workdir, 'base.sql');
    const headDump = join(workdir, 'head.sql');
    log('applying the BASE migrations to the local stack…');
    resetDb(workdir);
    dumpSchema(baseDump);
    log('applying the HEAD migrations to the local stack…');
    resetDb();
    dumpSchema(headDump);

    // diff exits 1 when the files differ — that is the success case.
    const d = spawnSync(
      'diff',
      ['-u', '-L', `base (${base.slice(0, 8)})`, '-L', 'head', baseDump, headDump],
      {
        encoding: 'utf-8',
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    if (d.status !== 0 && d.status !== 1)
      fail(`diff failed (exit ${d.status}) — refusing to render a partial report.`);
    const body = render({ base, migrationsAdded, diffBody: d.stdout.trim(), maxChars });
    if (flag('out')) writeFileSync(flag('out'), body);
    else process.stdout.write(body);
    log(
      d.status === 0
        ? 'no schema difference'
        : `schema difference rendered (${d.stdout.length} chars of raw diff)`,
    );
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
}

// Run only when invoked as a CLI; the test suite imports the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
