// check-errors: no raw provider/DB message may be marked safe for the
// UI (card #120). Production sanitizes server-function errors to
// "Internal Server Error" unless they are marked safe — so whatever is
// passed to `friendlyError(...)` / `markSafeError(...)` is exactly what
// the browser shows. Passing another error's `.message` straight
// through re-exposes Postgres hint text and provider internals to the
// user. DB failures have a dedicated route instead: parse the raise
// through the catalogue (src/lib/errors/catalogue.ts, `orbitFromPostgrest`)
// and throw that, or write literal copy.
//
// Plain `throw new Error(error.message)` needs no rule here: unmarked
// errors are sanitized on the wire, so the raw text never reaches the
// UI — only the safe-marking calls are the leak vector.
//
// Usage: node scripts/check-errors.mjs   (part of `pnpm lint`, so CI runs it)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = ['src'];
const WATCHED = /\.(ts|tsx)$/;
const SAFE_MARKERS = ['friendlyError(', 'markSafeError('];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (WATCHED.test(path)) out.push(path);
  }
  return out;
}

/** The argument span of each `friendlyError(` / `markSafeError(` call:
 *  balanced parens from the opening one, so multi-line and nested
 *  arguments are read whole (the same walking check-realtime.mjs uses
 *  for its binding objects). */
function safeCallArguments(source) {
  const calls = [];
  for (const marker of SAFE_MARKERS) {
    let at = source.indexOf(marker);
    while (at !== -1) {
      const open = source.indexOf('(', at);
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
      calls.push({ argument: source.slice(open + 1, close), start: at });
      at = source.indexOf(marker, close);
    }
  }
  return calls;
}

/** 1-based line of a character offset, for actionable messages. */
const lineOf = (source, offset) => source.slice(0, offset).split('\n').length;

const violations = [];

for (const file of SRC.flatMap(walk)) {
  const source = readFileSync(file, 'utf-8');
  for (const call of safeCallArguments(source)) {
    // A `.message` read inside the argument means a foreign error's
    // text is being passed through marked safe. (`.message` in a string
    // would be the same leak, so no quote-awareness is needed.)
    if (!/\.\s*message\b/.test(call.argument)) continue;
    violations.push(
      `${file}:${lineOf(source, call.start)}  a raw .message is marked safe for the UI`,
    );
  }
}

if (violations.length > 0) {
  console.error('check-errors: raw provider/DB messages marked safe for the UI (card #120)');
  for (const violation of violations) console.error(`  ${violation}`);
  console.error('');
  console.error('friendlyError/markSafeError is the exact set of texts users see. Parse DB');
  console.error('failures through the catalogue instead — orbitFromPostgrest(error) in');
  console.error(
    'src/lib/errors/catalogue.ts — or write the literal copy (see docs/standards/errors.md).',
  );
  process.exit(1);
}

console.log('check-errors: no raw provider/DB message is marked safe for the UI');
