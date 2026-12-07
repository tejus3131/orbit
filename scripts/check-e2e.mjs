// check-e2e: two rules from docs/guides/reliable-tests.md.
// - Every journey takes `test` from e2e/support/test.ts, which carries the
//   shared-seed guard. A journey that imports Playwright's own `test` runs
//   unguarded.
// - No journey sleeps with `waitForTimeout`: wait for a fact, or use
//   `waitForQuiet` / `holdFor` from e2e/support/quiet.ts.
//
// Usage: node scripts/check-e2e.mjs   (part of `pnpm lint`, so CI runs it)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const specs = readdirSync('e2e')
  .filter((file) => file.endsWith('.spec.ts'))
  .map((file) => join('e2e', file));

const offenders = specs.filter((file) =>
  // `import type` is fine: it brings no `test` with it.
  /^import\s+(?!type\b)[^;]*from '@playwright\/test';/m.test(readFileSync(file, 'utf8')),
);

if (offenders.length > 0) {
  console.error(
    `check-e2e: import { test, expect } from './support/test', not '@playwright/test':\n  ${offenders.join('\n  ')}`,
  );
  process.exit(1);
}
const sleepers = specs.filter((file) => readFileSync(file, 'utf8').includes('waitForTimeout('));
if (sleepers.length > 0) {
  console.error(
    `check-e2e: no waitForTimeout in journeys; use waitForQuiet or holdFor (e2e/support/quiet.ts):\n  ${sleepers.join('\n  ')}`,
  );
  process.exit(1);
}
console.log('check-e2e: ok');
