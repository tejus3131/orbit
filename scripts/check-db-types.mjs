// DB-types drift gate (#155): the committed src/types/database.generated.ts
// must be exactly what `supabase gen types typescript --local` emits from
// THIS branch's migrations. Regeneration happens first (`pnpm db:types`,
// needs the local stack up); this script only fails — with the fix in the
// message — when the regenerated file differs from the committed one, so a
// schema change can never merge with stale RPC/table types. CI's `server`
// job runs it right after the stack starts (docs/runbooks/ci-cd.md → W1).
//
// Usage: pnpm db:types:check   (part of the quality `server` job)
import { execFileSync } from 'node:child_process';

const FILE = 'src/types/database.generated.ts';

try {
  // --stat prints the offending diff summary into the job log; the exit
  // code, not the output, is the gate.
  execFileSync('git', ['diff', '--exit-code', '--stat', '--', FILE], { stdio: 'inherit' });
} catch {
  console.error(
    `${FILE} drifted from the schema.\n` +
      'Run `pnpm dev:reset && pnpm db:types` with the local stack up and commit the\n' +
      'regenerated file with your migration. Never hand-edit it.',
  );
  process.exit(1);
}
