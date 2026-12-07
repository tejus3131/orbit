// Every journey imports `test` from here (scripts/check-e2e.mjs enforces
// it). One database serves a whole shard, so a journey that leaves the
// shared seed changed breaks some LATER journey, and the red lands on the
// innocent one. The guard below fails the journey that made the change.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { test as base } from '@playwright/test';

import { changedSeedRows, readSeedState } from './seed-state';

// The local `test` below shadows the star export's.
export * from '@playwright/test';

export const test = base.extend<{ seedGuard: void }>({
  seedGuard: [
    async ({}, use, testInfo) => {
      // A deployed target (the perf run) has no local database to read.
      if (process.env.BASE_URL) return use();
      // Playwright empties outputDir when a run starts, so a leak is
      // remembered for this run only. Without the memory a retry would
      // start from the already-changed rows, see no change, and report
      // the culprit as merely "flaky".
      const leaks = join(testInfo.project.outputDir, 'seed-leaks.txt');
      const id = `${testInfo.testId}\n`;
      if (existsSync(leaks) && readFileSync(leaks, 'utf8').includes(id)) {
        throw new Error('This journey left the shared seed changed on an earlier attempt.');
      }
      const before = readSeedState();
      await use();
      const changed = changedSeedRows(before, readSeedState());
      if (changed.length === 0) return;
      mkdirSync(testInfo.project.outputDir, { recursive: true });
      appendFileSync(leaks, id);
      throw new Error(
        `This journey left the shared seed changed (docs/guides/reliable-tests.md):\n${changed.join('\n')}`,
      );
    },
    { auto: true },
  ],
});
