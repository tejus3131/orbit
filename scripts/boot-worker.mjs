// Boot check for the built Worker (card #253): CI builds the Worker but
// never runs it — e2e serves the build with Node — so a Worker-only boot
// break (a top-level `new URL(…, import.meta.url)` once stopped every
// workerd isolate at startup) shipped with every check green. This script
// starts the built artifact under `wrangler dev --local` with placeholder
// `--var` values (no secrets, no real Supabase URL — the built config's
// vars are overridden, never read), probes the shell, a public page and an
// unknown path, and fails on a startup error or any unexpected status.
//
// Used by `pnpm check:worker-boot` (CI's client job, after the build, and
// the tail of `pnpm preflight`) so the gate is one package script, not an
// inline CI command (docs/runbooks/ci-cd.md). Requires a prior
// `pnpm build` — it runs the build output, not the source.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CONFIG = path.join(ROOT, 'dist/server/wrangler.json');
const SERVER_BUNDLE = path.join(ROOT, 'dist/server/server.js');

// A dedicated port (not 3000, not the stack's): the check must run beside
// any local dev server without the stack lock. Override if taken.
const PORT = Number(process.env.BOOT_WORKER_PORT ?? 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const READY_TIMEOUT_MS = 60_000;
const PROBE_TIMEOUT_MS = 15_000;
const STOP_GRACE_MS = 5_000;

// Boot-time env validation (env.ts) requires these three; placeholders
// satisfy the schema (a URL, two ≥20-char strings) and nothing else. The
// signed-out pages probed here make no Supabase call, so the value never
// leaves the process — and must never be a real project URL or key.
const PLACEHOLDER_VARS = [
  `SUPABASE_URL:https://supabase.invalid`,
  `SUPABASE_PUBLISHABLE_KEY:boot-check-publishable-key-placeholder`,
  `SUPABASE_SECRET_KEY:boot-check-secret-key-placeholder00000`,
];

// The three surfaces the check answers for: the shell document (the
// asset layer's html-serving convention), a public page (the signed-out
// sign-in render — worker-served, so this is the probe a top-level throw
// turns into a 500), and a route nothing serves (the catch-all's 404).
const PROBES = [
  { pathname: '/_shell', expect: 200 },
  { pathname: '/sign-in', expect: 200 },
  { pathname: '/_boot-check-unknown', expect: 404 },
];

const wranglerBin = path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js');
if (!existsSync(wranglerBin) || !existsSync(CONFIG) || !existsSync(SERVER_BUNDLE)) {
  console.error(
    '[boot-worker] dist/server/wrangler.json (or the wrangler binary) is missing — run `pnpm build` (and `pnpm install`) first.',
  );
  process.exit(1);
}

const wrangler = spawn(
  process.execPath,
  [
    wranglerBin,
    'dev',
    '--local',
    '--config',
    CONFIG,
    '--ip',
    '127.0.0.1',
    '--port',
    String(PORT),
    ...PLACEHOLDER_VARS.map((v) => ['--var', v]).flat(),
    // Non-interactive everywhere (CI has no TTY; local must not block).
    '--show-interactive-dev-session=false',
  ],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
    // Own process group: `wrangler dev` spawns workerd, and the stop below
    // must take the whole tree down, not just the CLI.
    detached: process.platform !== 'win32',
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  },
);

// Ring buffer of wrangler's output: printed only on failure, so a green
// check does not bury CI logs in startup chatter.
const OUTPUT_LIMIT = 40;
const output = [];
for (const stream of ['stdout', 'stderr']) {
  wrangler[stream].on('data', (chunk) => {
    output.push(...chunk.toString('utf8').split('\n').filter(Boolean));
    if (output.length > OUTPUT_LIMIT) output.splice(0, output.length - OUTPUT_LIMIT);
  });
}

function stopWrangler(signal) {
  return new Promise((resolve) => {
    if (wrangler.exitCode !== null) return resolve();
    const done = () => resolve();
    wrangler.once('exit', done);
    // Negative PID: the process group (the CLI and workerd with it).
    const pid = process.platform === 'win32' ? wrangler.pid : -wrangler.pid;
    try {
      process.kill(pid, signal);
    } catch {
      // Already gone.
      resolve();
    }
    setTimeout(() => {
      wrangler.removeListener('exit', done);
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
      resolve();
    }, STOP_GRACE_MS);
  });
}

// The check never leaves a dev process behind — not on failure, not on
// the runner tearing the step down mid-run.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    void stopWrangler('SIGTERM').then(() => process.exit(1));
  });
}

// Every failure path goes through here: print, stop the process tree, exit.
async function fail(message) {
  console.error(message);
  await stopWrangler('SIGTERM');
  process.exit(1);
}

/** One probe: resolve to the status, or to `null` on a network error/timeout. */
async function probe(pathname, timeoutMs) {
  try {
    const res = await fetch(`${BASE}${pathname}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.arrayBuffer(); // Drain: keep the connection reusable.
    return res.status;
  } catch {
    return null;
  }
}

const startedAt = Date.now();
try {
  // Ready = the port answers at all (any status, including the 500 a
  // broken bundle produces); expectations are judged afterwards, so a
  // startable-but-broken Worker is caught by the probes below, while a
  // Worker that never starts is caught by the deadline or wrangler's exit.
  let ready = false;
  while (Date.now() - startedAt < READY_TIMEOUT_MS) {
    if (wrangler.exitCode !== null) {
      await fail(
        `[boot-worker] wrangler dev exited with code ${wrangler.exitCode} before answering — the Worker failed to start.\n` +
          output.join('\n'),
      );
    }
    if ((await probe('/_shell', 2_000)) !== null) {
      ready = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (!ready) {
    await fail(
      `[boot-worker] nothing answered on ${BASE} within ${READY_TIMEOUT_MS / 1000}s — the Worker failed to start.\n` +
        output.join('\n'),
    );
  }

  const failures = [];
  for (const { pathname, expect } of PROBES) {
    const at = Date.now();
    const status = await probe(pathname, PROBE_TIMEOUT_MS);
    const ms = Date.now() - at;
    if (status === expect) {
      console.log(`[boot-worker] GET ${pathname} → ${status} ✓ (${ms}ms)`);
    } else {
      failures.push(`GET ${pathname} → ${status ?? 'no response'} (expected ${expect})`);
    }
  }
  if (failures.length) {
    await fail(
      `[boot-worker] FAILED — unexpected response from the built Worker:\n  ${failures.join('\n  ')}\n` +
        `— the Worker started but did not serve; wrangler output:\n${output.join('\n')}`,
    );
  }
  console.log(
    `[boot-worker] PASSED — built Worker boots and serves on :${PORT} in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
  );
} finally {
  await stopWrangler('SIGTERM');
}
