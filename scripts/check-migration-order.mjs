// check-migration-order: the ordering half of the migration guard
// (card #271). A migration ADDED by a PR must carry a number strictly
// greater than the highest migration number already on the base branch:
// the guard fails it otherwise. Without this, a rebase can renumber a
// migration to 0127 under preview's 0127, merge clean, and the next
// `supabase db reset` applies them out of order (it happened — the
// tag-merge PR's rebases). Ordering is a separate failure mode from the
// append-only check (an edit of a merged migration fails there); this
// check only ever looks at ADDED files, so merged history is never
// re-linted.
//
// The base tip's highest number comes from the BASE BRANCH TIP, not the
// merge base: if another migration PR merged 0128 into preview while
// this PR was open, adding a second 0128 must fail too. Locally the
// base tip is origin/preview; in CI the workflow passes the PR's
// base.sha (the base tip at event time — always in the fetched merge
// history). A push after the base moved re-runs the check against the
// new tip, so the only gap is the seconds between the last check and
// the merge. Like the guard's other halves it fails CLOSED: an
// unresolvable base, or an added migration whose name carries no
// NNNN_ number, fails rather than passes blind.
//
// Usage: node scripts/check-migration-order.mjs [--base <ref>] [file.sql …]
//   (pnpm check:migration-order) — with no files, derives the added set
//   the same way check-migrations.mjs does: merge-base diff with
//   origin/preview plus untracked migration files.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** NNNN_description.sql — the leading 4-digit version, or null. */
export function migrationNumber(name) {
  const base = name.split('/').pop() ?? name;
  const m = /^(\d{4})_/.exec(base);
  return m ? Number(m[1]) : null;
}

/** The highest NNNN in a list of migration names (0 when none parses). */
export function maxMigrationNumber(names) {
  let max = 0;
  for (const name of names) {
    const n = migrationNumber(name);
    if (n !== null) max = Math.max(max, n);
  }
  return max;
}

/**
 * Pure evaluation: `added` are the PR's new migration paths, `base` the
 * base tip's migration paths. Returns the failure messages (empty =
 * pass): every added number strictly above the base's highest, no
 * number reused within the PR itself, and every added name parseable —
 * an unnumbered migration cannot be ordered, so it fails closed.
 * @param {string[]} added
 * @param {string[]} base
 */
export function evaluate(added, base) {
  const baseMax = maxMigrationNumber(base);
  const violations = [];
  const seen = new Map();
  for (const file of added) {
    const n = migrationNumber(file);
    if (n === null) {
      violations.push(`${file}: no NNNN_ number in the name — migrations are NNNN_description.sql`);
      continue;
    }
    if (n <= baseMax) {
      violations.push(
        `${file} (${String(n).padStart(4, '0')}) is not above the highest migration on the base branch (${String(baseMax).padStart(4, '0')}): it would apply out of order on the next \`supabase db reset\`. Renumber it past the base tip's highest.`,
      );
    }
    const prior = seen.get(n);
    if (prior !== undefined) {
      violations.push(
        `${file} (${String(n).padStart(4, '0')}) reuses ${prior}'s number within this PR`,
      );
    } else {
      seen.set(n, file);
    }
  }
  return violations;
}

// -------------------------------------------------------------------- main

const fail = (message) => {
  console.error(`check-migration-order: ${message}`);
  process.exit(1);
};

/** Migrations added on this branch, the same set CI's guard diffs
 * (shared with check-migrations.mjs): merge base with origin/preview,
 * plus untracked files so a check can run before `git add`. */
function addedMigrations() {
  let base;
  try {
    base = execFileSync('git', ['merge-base', 'origin/preview', 'HEAD'], {
      encoding: 'utf-8',
    }).trim();
  } catch {
    fail(
      'origin/preview is not available — run `git fetch origin`, or pass migration files to check directly.',
    );
  }
  if (!base) fail('merge-base with origin/preview resolved empty — refusing to run blind.');
  const list = (args) =>
    execFileSync('git', args, { encoding: 'utf-8' }).split('\n').filter(Boolean);
  return [
    ...new Set([
      ...list([
        'diff',
        '--name-only',
        '--diff-filter=A',
        base,
        'HEAD',
        '--',
        'supabase/migrations/',
      ]),
      ...list(['ls-files', '--others', '--exclude-standard', '--', 'supabase/migrations/']),
    ]),
  ];
}

/** Every migration name at a commit's supabase/migrations/. */
function baseMigrations(baseRef) {
  try {
    return execFileSync(
      'git',
      ['ls-tree', '-r', '--name-only', baseRef, '--', 'supabase/migrations/'],
      { encoding: 'utf-8' },
    )
      .split('\n')
      .filter(Boolean);
  } catch {
    fail(
      `base ref "${baseRef}" did not resolve — refusing to pass the order check blind (is the base fetched?).`,
    );
  }
}

function main() {
  const args = process.argv.slice(2);
  let baseRef = 'origin/preview';
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base') {
      baseRef = args[++i] ?? fail('--base needs a ref argument');
    } else {
      files.push(args[i]);
    }
  }
  const added = files.length > 0 ? files : addedMigrations();
  for (const file of added) {
    if (!existsSync(file)) fail(`${file} does not exist — refusing to run blind.`);
  }
  const violations = evaluate(added, baseMigrations(baseRef));
  if (violations.length > 0) {
    console.error('check-migration-order: added migrations out of order (card #271)');
    for (const violation of violations) console.error(`  ${violation}`);
    process.exit(1);
  }
  console.log(`check-migration-order: clean (${added.length} added migration(s) checked)`);
}

// Run only when invoked as a CLI; the test suite imports the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
