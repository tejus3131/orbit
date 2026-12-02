// check-realtime: every `postgres_changes` binding must carry a
// server-side `filter` (L1 rule 3 — docs/architecture/layers/
// l1-transport.md). An unfiltered binding makes Supabase RLS-check
// every change on that table against every connected viewer; on the
// free tier that is the biggest server-side cost (audit A-32, card
// #126), and it resnapshots open dashboards for changes they cannot
// even see.
//
// The allow-list below is the documented exception surface: an entry
// must carry a reason, must match a binding that exists (stale entries
// fail the check — fix a violation and the entry goes with it), and a
// PR that adds one justifies it in l1-transport.md too.
//
// Usage: node scripts/check-realtime.mjs   (wired into `pnpm preflight`)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Unfiltered bindings that are honest, each with its reason. Keyed
 * `<file>:<table>`. */
const ALLOW_UNFILTERED = {
  'src/lib/boards.ts:card_assignees':
    'card-side join table with no scope column (L1 rule 3 named exception): the board topic folds by the snapshot card set',
  'src/lib/boards.ts:card_tags':
    'card-side join table with no scope column (L1 rule 3 named exception): the board topic folds by the snapshot card set',
  'src/lib/boards.ts:card_comments':
    'card-side join table with no scope column (L1 rule 3 named exception): the board topic folds by the snapshot card set',
  'src/lib/boards.ts:card_counters':
    'card-side counter table (PK card_id, no board column — same class as the named exception): the fold skips counters for cards not in the board',
};

const SRC = ['src'];
const WATCHED = /\.(ts|tsx)$/;

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (WATCHED.test(path)) out.push(path);
  }
  return out;
}

/** The `postgres_changes` binding objects in a source file, with their
 * character ranges: `.on('postgres_changes', { … }, handler)`. The
 * object is flat (event/schema/table/filter strings), but filter
 * values are template literals — `${id}` carries braces — so the
 * object is walked with a brace counter instead of a lazy match. */
function bindingObjects(source) {
  const objects = [];
  const needle = "'postgres_changes'";
  let at = source.indexOf(needle);
  while (at !== -1) {
    const open = source.indexOf('{', at);
    if (open === -1) break;
    let depth = 0;
    let close = -1;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}') {
        depth--;
        if (depth === 0) {
          close = i;
          break;
        }
      }
    }
    if (close === -1) break;
    objects.push({ text: source.slice(open, close + 1), start: open });
    at = source.indexOf(needle, close);
  }
  return objects;
}

/** 1-based line of a character offset, for actionable messages. */
const lineOf = (source, offset) => source.slice(0, offset).split('\n').length;

const violations = [];
const usedAllowKeys = new Set();

for (const file of SRC.flatMap(walk)) {
  const source = readFileSync(file, 'utf8');
  for (const binding of bindingObjects(source)) {
    const table = /table\s*:\s*'([^']+)'/.exec(binding.text)?.[1];
    // `filter:` or the object-shorthand `filter,` (prettier collapses
    // `{ filter: filter }`); binding objects carry only these keys and
    // literal values, so the bare word cannot appear in a value.
    if (/\bfilter\b/.test(binding.text)) continue;
    const key = `${file}:${table ?? '<unknown table>'}`;
    if (ALLOW_UNFILTERED[key]) {
      usedAllowKeys.add(key);
      continue;
    }
    violations.push(
      `${file}:${lineOf(source, binding.start)}  unfiltered postgres_changes binding on ${
        table ?? 'an unknown table'
      }`,
    );
  }
}

for (const key of Object.keys(ALLOW_UNFILTERED)) {
  if (!usedAllowKeys.has(key)) {
    violations.push(
      `${key}  allow-list entry matches no unfiltered binding — the fix landed, remove the entry`,
    );
  }
}

if (violations.length > 0) {
  console.error('check-realtime: unfiltered postgres_changes bindings (L1 rule 3)');
  for (const violation of violations) console.error(`  ${violation}`);
  console.error('');
  console.error('Add a filter (workspace_id / user_id / board_id / tag_id …), or, if the');
  console.error('table genuinely has no scope column, add an ALLOW_UNFILTERED entry with a');
  console.error('reason and justify it in docs/architecture/layers/l1-transport.md.');
  process.exit(1);
}

console.log(
  `check-realtime: every postgres_changes binding is filtered (${usedAllowKeys.size} documented exception${usedAllowKeys.size === 1 ? '' : 's'})`,
);
