// gen-migration: the declarative → migration step of the schema
// workflow (card #158 item 3). `supabase/schemas/functions/` holds a
// per-op function's SQL as the source of truth; this script turns one
// file into the next numbered migration — provenance header + the
// file's bytes verbatim — so a function change is written and reviewed
// as the small declarative diff it is, and the migration that ships is
// generated, never hand-copied. Merged migrations are never touched: a
// later change to the same file generates the NEXT migration (L0 rule
// 1). The round-trip proof (`supabase db diff` must find no changes
// after a reset + re-apply of the file) lives in the L0 doc
// (docs/architecture/layers/l0-database.md), which owns the workflow.
//
// Usage: node scripts/gen-migration.mjs <schema-file> <slug>
//   node scripts/gen-migration.mjs \
//     supabase/schemas/functions/account_export_lists.sql \
//     account_export_lists
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MIGRATIONS_DIR = 'supabase/migrations';
const SCHEMAS_PREFIX = 'supabase/schemas/';

/** The next free migration number: max existing NNNN + 1 (1 when none). */
export function nextMigrationNumber(names) {
  let max = 0;
  for (const name of names) {
    const m = /^(\d{4})_/.exec(name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

/**
 * The migration's bytes: a provenance header + the declarative file,
 * verbatim. Verbatim is the point — the file is the source of truth,
 * so the migration must not paraphrase it.
 */
export function buildMigration(body, { number, slug, schemaPath }) {
  const nn = String(number).padStart(4, '0');
  const header = [
    `-- ${nn}_${slug}.sql — generated from ${schemaPath} (card #158 item 3).`,
    '--',
    '-- The declarative file is the source of truth; this migration is its',
    '-- generated copy, not a hand edit. Change the file, then regenerate:',
    `--   node scripts/gen-migration.mjs ${schemaPath} ${slug}`,
    '-- A later change to the same function is a NEW migration (merged',
    '-- history is never edited — L0 rule 1).',
    '',
  ].join('\n');
  return header + body;
}

function main() {
  const [schemaPath, slug] = process.argv.slice(2);
  if (!schemaPath || !slug) {
    console.error('usage: node scripts/gen-migration.mjs <schema-file> <slug>');
    process.exit(1);
  }
  if (!schemaPath.startsWith(SCHEMAS_PREFIX) || !schemaPath.endsWith('.sql')) {
    console.error(`gen-migration: ${schemaPath} must live under ${SCHEMAS_PREFIX} (a .sql file)`);
    process.exit(1);
  }
  if (!/^[a-z0-9_]+$/.test(slug)) {
    console.error(`gen-migration: slug "${slug}" must be lowercase snake_case`);
    process.exit(1);
  }
  if (!existsSync(schemaPath)) {
    console.error(`gen-migration: ${schemaPath} does not exist`);
    process.exit(1);
  }
  const number = nextMigrationNumber(readdirSync(MIGRATIONS_DIR));
  const target = join(MIGRATIONS_DIR, `${String(number).padStart(4, '0')}_${slug}.sql`);
  if (existsSync(target)) {
    console.error(`gen-migration: ${target} already exists — refusing to overwrite`);
    process.exit(1);
  }
  writeFileSync(
    target,
    buildMigration(readFileSync(schemaPath, 'utf-8'), { number, slug, schemaPath }),
  );
  console.log(`gen-migration: wrote ${target}`);
}

// Run only when invoked as a CLI; the test suite imports the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
