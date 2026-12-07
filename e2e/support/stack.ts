// The local Supabase stack's public coordinates, read from the running
// CLI stack (`supabase status -o env`) — never from .env or a secret
// store. The keys the CLI prints are the stack's fixed local defaults,
// identical on every machine and useless against a hosted project.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export type LocalStack = {
  apiUrl: string;
  publishableKey: string;
  secretKey: string;
  mailpitUrl: string;
};

let cached: LocalStack | null = null;

export function localStack(): LocalStack {
  if (cached) return cached;
  let raw: string;
  try {
    raw = execFileSync('supabase', ['status', '-o', 'env'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    throw new Error(
      'e2e: the local Supabase stack is not running — `pnpm dev:stack && pnpm dev:reset` first.',
    );
  }
  const env = Object.fromEntries(
    raw
      .split('\n')
      .map((line) => line.match(/^([A-Z_]+)="?(.*?)"?$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => [m[1], m[2]]),
  );
  const need = (key: string) => {
    const value = env[key];
    if (!value) throw new Error(`e2e: \`supabase status -o env\` printed no ${key}`);
    return value;
  };
  cached = {
    apiUrl: need('API_URL'),
    publishableKey: need('PUBLISHABLE_KEY'),
    secretKey: need('SECRET_KEY'),
    mailpitUrl: env.MAILPIT_URL ?? 'http://127.0.0.1:54324',
  };
  return cached;
}

const dbContainer = (): string => {
  const projectId =
    readFileSync('supabase/config.toml', 'utf8').match(/^project_id = "(.+)"$/m)?.[1] ?? '';
  if (!projectId) throw new Error('e2e: no project_id in supabase/config.toml');
  return `supabase_db_${projectId}`;
};

const psql = (args: string[]) => ['exec', dbContainer(), 'psql', '-U', 'postgres', ...args];

/** Run seed-shape SQL against the local stack's Postgres, straight
 *  through docker (the j5 pattern: Docker is a prerequisite wherever
 *  the stack runs, a local psql is not). For ARRANGING and RESTORING
 *  durable state around a journey — never for a verdict the app's own
 *  surfaces should carry. */
export function stackSql(...statements: string[]): void {
  execFileSync(
    'docker',
    psql(['-d', 'postgres', '-q', ...statements.flatMap((sql) => ['-c', sql])]),
    { stdio: ['ignore', 'ignore', 'ignore'] },
  );
}

/** The rows of a one-column query, one string each. */
export function stackQuery(sql: string): string[] {
  const out = execFileSync('docker', psql(['-d', 'postgres', '-tA', '-c', sql]), {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return out.split('\n').filter(Boolean);
}
