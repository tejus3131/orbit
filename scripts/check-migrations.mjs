// check-migrations: destructive-change lint for NEW migrations (card
// #158). A migration added by a PR that drops or renames a table or
// column, rewrites a column's type, or truncates data must be the
// contract half of an expand/contract pair — and must say so in the
// file with a marker comment: `-- expand-contract: <reason>` (any SQL
// comment — line or block — starting with that prefix and carrying a
// non-empty reason). Without the marker the guard fails the PR; with
// it, the reviewer reads the plan where the destruction happens.
//
// Destructive (L0 rule 12): DROP TABLE · DROP COLUMN (incl. the bare
// `ALTER TABLE … DROP col` form) · RENAME COLUMN (incl. the bare
// `ALTER TABLE … RENAME col TO …` form) · `ALTER TABLE … RENAME TO` ·
// `ALTER COLUMN … TYPE` (incl. `SET DATA TYPE`) · TRUNCATE.
// Not destructive: DROP FUNCTION/POLICY/TRIGGER/INDEX/VIEW, DROP
// CONSTRAINT, RENAME CONSTRAINT/INDEX — re-creatable, data-free — nor
// are the `truncate` privilege and trigger event, or removing a table
// from a publication.
//
// Matches inside `--` comments, `/* */` comments and 'string literals'
// are ignored (the scanner blanks them); statements inside
// dollar-quoted function bodies ARE checked — they execute with the
// migration like any other statement.
//
// Only NEW migrations are ever checked — the caller owns "new". CI's
// migration guard (pr-intel.yml) passes exactly the files its
// merge-base diff reports as added; with no arguments this script
// derives the same set locally: added since the merge base with
// origin/preview, plus untracked migration files (so a check can run
// before `git add`, like check-docs). Fails closed, like the guard.
//
// Usage: node scripts/check-migrations.mjs [file.sql …]  (pnpm check:migrations)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Blank out comments and string literals, same length as the input so
 * match offsets line up with the original file. `comments` holds each
 * comment's raw text, marker and delimiters included — the marker
 * lives there, never in code. Dollar-quoted bodies (`$$…$$`) stay
 * code: plpgsql statements inside them execute with the migration,
 * so their strings and comments are scanned like top-level ones.
 * @param {string} sql
 */
export function scanSql(sql) {
  const code = sql.split('');
  const comments = [];
  let i = 0;
  while (i < sql.length) {
    const two = sql.slice(i, i + 2);
    if (two === '--') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      comments.push(sql.slice(i, stop));
      code.fill(' ', i, stop);
      i = stop;
    } else if (two === '/*') {
      // Block comments nest in Postgres.
      let depth = 1;
      let j = i + 2;
      while (j < sql.length && depth > 0) {
        if (sql.startsWith('/*', j)) {
          depth++;
          j += 2;
        } else if (sql.startsWith('*/', j)) {
          depth--;
          j += 2;
        } else j++;
      }
      const stop = depth === 0 ? j : sql.length;
      comments.push(sql.slice(i, stop));
      for (let k = i; k < stop; k++) if (code[k] !== '\n') code[k] = ' ';
      i = stop;
    } else if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'")
          j += 2; // '' escape
        else if (sql[j] === "'") {
          j++;
          break;
        } else j++;
      }
      for (let k = i; k < Math.min(j, sql.length); k++) if (code[k] !== '\n') code[k] = ' ';
      i = Math.min(j, sql.length);
    } else {
      i++;
    }
  }
  return { code: code.join(''), comments };
}

// One entry per reportable kind. The bare-DROP and bare-RENAME forms
// exclude the sub-commands that drop or rename things other than
// columns (constraint, identity, default, not null, …); the rename
// forms anchor on ALTER TABLE, so `ALTER INDEX/DOMAIN … RENAME TO`
// never matches.
const DESTRUCTIVE = [
  // `ALTER PUBLICATION … DROP TABLE` only stops replicating the table.
  { kind: 'DROP TABLE', re: /(?<!\balter\s+publication\s+[\w."]+\s+)\bdrop\s+table\b/gi },
  { kind: 'DROP COLUMN', re: /\bdrop\s+column\b/gi },
  {
    kind: 'DROP COLUMN (bare `ALTER TABLE … DROP col`)',
    re: /\balter\s+table\b[^;]*?\bdrop\s+(?!column\b|constraint\b|default\b|not\b|null\b|identity\b|expression\b|stored\b|owner\b|index\b)(?:"[^"]*"|[\w.]+)/gi,
  },
  { kind: 'RENAME COLUMN', re: /\brename\s+column\b/gi },
  {
    kind: 'table rename (`ALTER TABLE … RENAME TO`)',
    re: /\balter\s+table\b[^;]*?\brename\s+to\b/gi,
  },
  {
    kind: 'column rename (bare `ALTER TABLE … RENAME col TO`)',
    re: /\balter\s+table\b[^;]*?\brename\s+(?!to\b|column\b|constraint\b|index\b)(?:"[^"]*"|[\w.]+)\s+to\b/gi,
  },
  {
    kind: 'ALTER COLUMN … TYPE',
    re: /\balter\s+column\s+(?:"[^"]*"|[\w.]+)\s+(?:set\s+data\s+)?type\b/gi,
  },
  // The statement, not the word: a privilege list (`revoke truncate on …`)
  // or a trigger event (`before truncate on …`) removes no data.
  { kind: 'TRUNCATE', re: /\btruncate\b(?!\s*[(,]|\s+(?:on|or|from|to)\b)/gi },
];

/** Every destructive statement in one migration's SQL, with its line. */
export function destructiveStatements(sql) {
  const { code } = scanSql(sql);
  const hits = [];
  for (const { kind, re } of DESTRUCTIVE) {
    for (const m of code.matchAll(re)) {
      hits.push({ kind, line: code.slice(0, m.index).split('\n').length });
    }
  }
  hits.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind));
  return hits;
}

// The escape hatch: a SQL comment that starts an expand-contract
// explanation. The reason must be non-empty — an unexplained marker
// explains nothing.
const MARKER = /^(?:--|\/\*)\s*expand-contract:\s*\S/i;

/** True when the file carries an explicit expand-contract marker. */
export function hasExpandContractMarker(sql) {
  return scanSql(sql).comments.some((comment) => MARKER.test(comment));
}

/**
 * The verdict on one migration's SQL: `hits` lists every destructive
 * statement; `allowed` is true when there are none, or the file
 * explains them with an expand-contract marker.
 * @param {string} sql
 */
export function checkSql(sql) {
  const hits = destructiveStatements(sql);
  return { hits, allowed: hits.length === 0 || hasExpandContractMarker(sql) };
}

// -------------------------------------------------------------------- main

const fail = (message) => {
  console.error(`check-migrations: ${message}`);
  process.exit(1);
};

/** Migrations added on this branch, the same set CI's guard diffs:
 * merge base with origin/preview (never the merged history), plus
 * untracked files — a check must run before `git add`, like check-docs. */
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

function main() {
  const args = process.argv.slice(2);
  const files = args.length > 0 ? args : addedMigrations();
  const violations = [];
  for (const file of files) {
    if (!existsSync(file)) fail(`${file} does not exist — refusing to run blind.`);
    const { hits, allowed } = checkSql(readFileSync(file, 'utf-8'));
    if (hits.length === 0) continue;
    if (allowed) {
      console.log(
        `  ${file}: destructive change explained by an expand-contract marker (${hits.map((h) => h.kind).join(', ')})`,
      );
    } else {
      for (const { kind, line } of hits) violations.push(`${file}:${line}  ${kind}`);
    }
  }
  if (violations.length > 0) {
    console.error(
      'check-migrations: destructive change without an expand-contract marker (card #158)',
    );
    for (const violation of violations) console.error(`  ${violation}`);
    console.error('');
    console.error('Dropping or renaming a table or column, changing a column type, or truncating');
    console.error('is the contract half of an expand/contract pair: expand first (new shape, dual');
    console.error(
      'writes, backfill), deploy and drain, then this migration. Say which step this is',
    );
    console.error('with a marker comment inside the file:');
    console.error('');
    console.error('  -- expand-contract: <reason>');
    process.exit(1);
  }
  console.log(`check-migrations: clean (${files.length} migration(s) checked)`);
}

// Run only when invoked as a CLI; the test suite imports the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
