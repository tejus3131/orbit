// check-e2e: every journey takes `test` from e2e/support/test.ts, which
// carries the shared-seed guard (docs/guides/reliable-tests.md). A journey that
// imports Playwright's own `test` runs unguarded.
//
// Usage: node scripts/check-e2e.mjs   (part of `pnpm lint`, so CI runs it)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const offenders = readdirSync('e2e')
  .filter((file) => file.endsWith('.spec.ts'))
  .map((file) => join('e2e', file))
  .filter((file) =>
    // `import type` is fine: it brings no `test` with it.
    /^import\s+(?!type\b)[^;]*from '@playwright\/test';/m.test(readFileSync(file, 'utf8')),
  );

if (offenders.length > 0) {
  console.error(
    `check-e2e: import { test, expect } from './support/test', not '@playwright/test':\n  ${offenders.join('\n  ')}`,
  );
  process.exit(1);
}
console.log('check-e2e: ok');
