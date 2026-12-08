// `pnpm local`: run the current branch against the local Supabase stack,
// with live reload (stage 0 of the redesign plan). It starts the stack,
// brings the database in step with the branch's migrations, and starts
// the app with the stack's own settings. Nothing is written to disk and
// no .env is read here: the values it passes win over any .env file, so
// the app cannot reach a hosted project by accident.
//
//   pnpm local            keep local data when the schema allows it
//   pnpm local --reset    start again from migrations + seed
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';

const PORT = 3000;

/**
 * What the database needs to match the branch. `applied` and `files` are
 * `<version>_<name>` strings in order. New migrations on top of what is
 * applied keep the data; anything else means the database came from
 * another branch.
 */
export function planDatabase(applied, files) {
  if (!applied.every((id, index) => files[index] === id)) return 'reset';
  return applied.length === files.length ? 'current' : 'migrate';
}

/** The `KEY="value"` lines of `supabase status -o env`. */
export function parseStatus(raw) {
  return Object.fromEntries(
    raw
      .split('\n')
      .map((line) => line.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2]]),
  );
}

/** Settings for the app: the local stack, and nothing that sends mail,
 *  push or telemetry outside this machine. */
export function appEnv(status) {
  return {
    SUPABASE_URL: status.API_URL,
    SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: status.SECRET_KEY,
    VITE_SUPABASE_URL: status.API_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
    RESEND_API_KEY: '',
    VAPID_PRIVATE_KEY: '',
    // A closed local port: telemetry and flag calls a configured .env
    // would make go nowhere. (An empty value fails env validation.)
    POSTHOG_HOST: 'http://127.0.0.1:9',
    // Pages that print this deployment's endpoints print the local ones.
    VITE_APP_URL: `http://localhost:${PORT}`,
    // SSR in Node: workerd cannot reach the local Realtime socket.
    DEV_EDGE: '0',
  };
}

function say(message) {
  process.stdout.write(`[local] ${message}\n`);
}

function fail(message) {
  process.stderr.write(`[local] ${message}\n`);
  process.exit(1);
}

function run(command, args) {
  return spawnSync(command, args, { stdio: 'inherit' }).status === 0;
}

function quiet(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

function works(command, args) {
  try {
    quiet(command, args);
    return true;
  } catch {
    return false;
  }
}

// Ask rather than bind: a server listening on one loopback address does
// not stop a bind on another.
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = connect({ port, host: 'localhost' });
    socket.once('connect', () => {
      socket.end();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

function appliedMigrations() {
  const project = readFileSync('supabase/config.toml', 'utf8').match(/^project_id = "(.+)"$/m)?.[1];
  const sql = "select version || '_' || name from supabase_migrations.schema_migrations order by 1";
  return quiet('docker', ['exec', `supabase_db_${project}`, 'psql', '-U', 'postgres', '-tAc', sql])
    .split('\n')
    .filter(Boolean);
}

function branchMigrations() {
  return readdirSync('supabase/migrations')
    .filter((file) => file.endsWith('.sql'))
    .map((file) => file.slice(0, -'.sql'.length))
    .sort();
}

async function main() {
  if (!works('docker', ['info'])) fail('Docker is not running. Start it, then run this again.');
  if (!works('supabase', ['--version'])) {
    fail('Supabase CLI not found: brew install supabase/tap/supabase');
  }
  if (await portInUse(PORT)) {
    fail(`Port ${PORT} is in use. Stop what is on it: sign-in links only work on that port.`);
  }

  if (!works('supabase', ['status'])) {
    say('starting the database stack (the first time takes a few minutes)…');
    if (!run('supabase', ['start'])) {
      if (existsSync('supabase/.temp/project-ref')) {
        say('this checkout is linked to a hosted project, which pins other images.');
        say('Try `supabase unlink`, or run from a worktree.');
      }
      fail('the stack did not start.');
    }
  }

  const plan = process.argv.includes('--reset')
    ? 'reset'
    : planDatabase(appliedMigrations(), branchMigrations());
  if (plan === 'reset') {
    say('rebuilding the database for this branch. Local data is replaced by the seed.');
    if (!run('supabase', ['db', 'reset', '--local'])) fail('the database reset failed.');
  } else if (plan === 'migrate') {
    say('applying new migrations, keeping local data.');
    if (!run('supabase', ['migration', 'up', '--local'])) {
      fail('a migration failed. `pnpm local --reset` starts clean.');
    }
  }

  const status = parseStatus(quiet('supabase', ['status', '-o', 'env']));
  for (const key of ['API_URL', 'PUBLISHABLE_KEY', 'SECRET_KEY']) {
    if (!status[key]) fail(`\`supabase status\` printed no ${key}. Check the CLI version.`);
  }

  say(`app:   http://localhost:${PORT}`);
  say(`mail:  ${status.MAILPIT_URL ?? 'http://127.0.0.1:54324'} (open it for the sign-in link)`);
  say('sign in as demo@example.test (also marco@, lena@, priya@, kenji@example.test)');

  const app = spawn('pnpm', ['exec', 'vite', '--port', String(PORT), '--strictPort'], {
    stdio: 'inherit',
    env: { ...process.env, ...appEnv(status) },
  });
  app.on('exit', (code) => process.exit(code ?? 0));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
