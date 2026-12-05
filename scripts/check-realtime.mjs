// check-realtime: every `postgres_changes` binding must carry a
// server-side `filter` (L1 rule 3 — docs/architecture/layers/
// l1-transport.md). An unfiltered binding makes Supabase RLS-check
// every change on that table against every connected viewer; on the
// free tier that is the biggest server-side cost (audit A-32, card
// #126), and it resnapshots open dashboards for changes they cannot
// even see.
//
// There is no allow-list: 0095 gave every producer-bound table a scope
// column (workspace_id, board_id — or the row's own user_id), so an
// "honest exception" no longer exists. A table that genuinely cannot
// be scoped needs a migration first (see 0095), not an exemption.
//
// It also enforces private channels for the browser (L1): every channel
// a `browserClient` file creates must join with
// `config: { private: true }`, so channel membership stays authorized
// by the database (RLS on realtime.messages, migration 0102). Server
// producers (the `live()` streams in boards.ts / workspaces.ts /
// notifications.ts) are postgres_changes-only and stay public — their
// row events are already authorized per-event by the underlying tables'
// RLS.
//
// And the data topics (ADR-0030, card #288): a `.channel(` whose topic
// matches the data-topic grammar (`board:<id>:<v>`, `workspace:<id>:<v>`,
// `user:<uid>`) may appear ONLY in the one v2 transport module, and
// nothing anywhere sends on a data-topic channel — they are receive-only
// for browsers (D1/A1/A6).
//
// Usage: node scripts/check-realtime.mjs   (part of `pnpm lint`, so CI runs it)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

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

/** The arguments of every `.channel(…)` call in the file: the text from
 * `channel(` to the matching close paren, with the call's start offset.
 * Parens inside string literals would break this — channel topics in
 * this codebase are template literals without parens, which the
 * private-channel rule below would surface loudly if that ever changes. */
function channelCalls(source) {
  const calls = [];
  const needle = '.channel(';
  let at = source.indexOf(needle);
  while (at !== -1) {
    const open = at + needle.length - 1;
    let depth = 0;
    let close = -1;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') {
        depth--;
        if (depth === 0) {
          close = i;
          break;
        }
      }
    }
    if (close === -1) break;
    calls.push({ text: source.slice(open, close + 1), start: at });
    at = source.indexOf(needle, close);
  }
  return calls;
}

/** 1-based line of a character offset, for actionable messages. */
const lineOf = (source, offset) => source.slice(0, offset).split('\n').length;

// The data-topic grammar's first argument: a quote or backtick, the kind,
// then the colon. Board/workspace data topics carry the version suffix —
// `board:${id}:${v}` (a second `:${`) — so the v1 server producer's
// unversioned public `board:${id}` postgres_changes channel is NOT one.
// User topics are unversioned by the grammar. `presence-board-<id>` does
// not match (the quote must sit directly before the kind).
const DATA_TOPIC_PATTERN = /['"`](?:board|workspace):[^'"`]*:\$\{|['"`]user:/;
const TRANSPORT_MODULE = join('src', 'lib', 'rt', 'connection.ts');

const violations = [];

for (const file of SRC.flatMap(walk)) {
  const source = readFileSync(file, 'utf-8');
  for (const binding of bindingObjects(source)) {
    const table = /table\s*:\s*'([^']+)'/.exec(binding.text)?.[1];
    // `filter:` or the object-shorthand `filter,` (prettier collapses
    // `{ filter: filter }`); binding objects carry only these keys and
    // literal values, so the bare word cannot appear in a value.
    if (/\bfilter\b/.test(binding.text)) continue;
    violations.push(
      `${file}:${lineOf(source, binding.start)}  unfiltered postgres_changes binding on ${
        table ?? 'an unknown table'
      }`,
    );
  }
  // A file that uses the browser client runs its channels in the
  // visitor's browser: every channel it creates must join private so
  // realtime.messages RLS authorizes the join (migration 0102).
  if (/\bbrowserClient\b/.test(source)) {
    for (const call of channelCalls(source)) {
      if (/private\s*:\s*true/.test(call.text)) continue;
      const topic = /'([^']*)'/.exec(call.text)?.[1] ?? '…';
      violations.push(
        `${file}:${lineOf(source, call.start)}  browser channel '${topic}' joins without config: { private: true }`,
      );
    }
  }
  // Data topics live in the ONE v2 transport module, receive-only
  // (ADR-0030 D1, A6; card #288).
  const dataTopicCalls = channelCalls(source).filter((call) => DATA_TOPIC_PATTERN.test(call.text));
  for (const call of dataTopicCalls) {
    if (file === TRANSPORT_MODULE) continue;
    const topic = call.text
      .slice(call.text.indexOf('(') + 1)
      .split(',')[0]
      ?.trim();
    violations.push(
      `${file}:${lineOf(source, call.start)}  data-topic channel (${topic}) outside the v2 transport module (${TRANSPORT_MODULE})`,
    );
  }
  if (file === TRANSPORT_MODULE || dataTopicCalls.length > 0) {
    const send = /\.send\s*\(/.exec(source);
    if (send) {
      violations.push(
        `${file}:${lineOf(source, send.index)}  send on a data-topic channel — data topics are receive-only for browsers`,
      );
    }
  }
}

if (violations.length > 0) {
  console.error('check-realtime: rule violations (L1 — docs/architecture/layers/l1-transport.md)');
  for (const violation of violations) console.error(`  ${violation}`);
  console.error('');
  console.error(
    'Every postgres_changes binding needs a filter (workspace_id / user_id / board_id /',
  );
  console.error(
    'tag_id …). If the table genuinely has no column to scope by, add one in a migration',
  );
  console.error(
    'first (see 0095) — an unfiltered binding RLS-checks every change against every viewer.',
  );
  console.error(
    'Every browser channel needs { config: { private: true } } so its join is authorized by',
  );
  console.error(
    'realtime.messages RLS (see 0102) — add the config, or move the channel server-side.',
  );
  process.exit(1);
}

console.log(
  'check-realtime: every postgres_changes binding is filtered; every browser channel is private; data-topic channels live only in the v2 transport module and never send',
);
