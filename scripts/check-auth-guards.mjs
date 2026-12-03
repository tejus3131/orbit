// check-auth-guards: every SERVER session check must go through the two
// helpers in src/lib/require-user.ts (card #127) — requireUser (local
// getClaims) for everyday actions, requireFreshUser (getUser) for
// sensitive ones. A direct `supabase.auth.getUser()` / `getClaims()`
// bypasses that decision: getUser quietly adds an auth round trip to a
// read path, or worse, getClaims quietly turns a revoked-session
// refusal into an up-to-1-hour acceptance on a sensitive action.
//
// The allow-list below is explicit and each entry carries its reason:
//  - src/lib/require-user.ts — the helpers themselves.
//  - src/components/ThemeSync.tsx — the BROWSER client (browserClient()),
//    subscribing to realtime from the client; not a server call site.
//    Any server-shaped code needs the helpers.
//
// Usage: node scripts/check-auth-guards.mjs   (part of `pnpm lint`, so CI runs it)
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = ['src'];
const WATCHED = /\.(ts|tsx)$/;
const ALLOWED = new Set(['src/lib/require-user.ts', 'src/components/ThemeSync.tsx']);
const DIRECT_CALL = /\.auth\.(?:getUser|getClaims)\(/g;

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (WATCHED.test(path)) out.push(path);
  }
  return out;
}

const violations = [];

for (const file of SRC.flatMap(walk)) {
  if (ALLOWED.has(file)) continue;
  const source = readFileSync(file, 'utf-8');
  for (const match of source.matchAll(DIRECT_CALL)) {
    const line = source.slice(0, match.index).split('\n').length;
    violations.push(
      `${file}:${line}  direct ${match[0].slice(0, -1)}() — use requireUser/requireFreshUser (src/lib/require-user.ts)`,
    );
  }
}

if (violations.length > 0) {
  console.error('check-auth-guards: direct getUser()/getClaims() outside the helpers (card #127)');
  for (const violation of violations) console.error(`  ${violation}`);
  console.error('');
  console.error('Everyday actions: requireUser (local JWT verification, no auth round trip).');
  console.error('Sensitive actions: requireFreshUser (asks Supabase Auth, revocation checked).');
  console.error('A raw call needs a real reason — add it to this script with that reason.');
  process.exit(1);
}

console.log(
  `check-auth-guards: every session check flows through require-user.ts (${ALLOWED.size - 1} allow-listed browser call site)`,
);
