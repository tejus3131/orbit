// Boot check for the links Worker (ADR-0052). It has no address of its own,
// so it is started the way it runs: next to a caller with a service binding.
// The caller here is a few lines in a temporary folder that ask for one
// address. Only addresses the Worker must refuse are asked: nothing leaves
// the machine. Part of `pnpm check:worker-boot`.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.BOOT_LINKS_PORT ?? 8798);
const READY_TIMEOUT_MS = 60_000;

const folder = mkdtempSync(path.join(tmpdir(), 'orbit-links-'));
writeFileSync(
  path.join(folder, 'caller.js'),
  `export default {
    async fetch(request, env) {
      const address = new URL(request.url).searchParams.get('address');
      if (!address) return new Response((await env.LINKS.fetch(request)).status);
      return Response.json({ answer: await env.LINKS.read(address) });
    },
  };`,
);
writeFileSync(
  path.join(folder, 'wrangler.json'),
  JSON.stringify({
    name: 'links-caller',
    main: 'caller.js',
    compatibility_date: '2026-07-22',
    services: [{ binding: 'LINKS', service: 'orbit-links' }],
  }),
);

const output = [];
const wrangler = spawn(
  process.execPath,
  [
    path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
    'dev',
    '--local',
    `--config=${path.join(folder, 'wrangler.json')}`,
    `--config=${path.join(ROOT, 'workers/links/wrangler.jsonc')}`,
    '--ip=127.0.0.1',
    `--port=${PORT}`,
    '--show-interactive-dev-session=false',
  ],
  {
    cwd: folder,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Its own group: the stop below takes workerd with it.
    detached: true,
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  },
);
for (const stream of ['stdout', 'stderr'])
  wrangler[stream].on('data', (chunk) => output.push(chunk.toString('utf8')));

async function stop(code) {
  if (wrangler.exitCode === null) {
    const gone = new Promise((resolve) => wrangler.once('exit', resolve));
    const signal = (name) => {
      try {
        process.kill(-wrangler.pid, name);
      } catch {
        // Already gone.
      }
    };
    signal('SIGTERM');
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 5000))]);
    signal('SIGKILL');
  }
  rmSync(folder, { recursive: true, force: true });
  process.exit(code);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void stop(1));

async function ask(address) {
  try {
    const url = `http://127.0.0.1:${PORT}/?address=${encodeURIComponent(address)}`;
    const answer = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return answer.ok ? JSON.stringify(await answer.json()) : `status ${answer.status}`;
  } catch {
    return null;
  }
}

const REFUSED = [
  'http://127.0.0.1/',
  'http://169.254.169.254/latest/meta-data',
  'https://orbit.tejusgupta.dev/',
  'nonsense',
];
const started = Date.now();
let last = null;
while (Date.now() - started < READY_TIMEOUT_MS && wrangler.exitCode === null) {
  last = await ask(REFUSED[0]);
  if (last === '{"answer":null}') break;
  await new Promise((resolve) => setTimeout(resolve, 300));
}
const answers = [last];
if (last !== null) for (const address of REFUSED.slice(1)) answers.push(await ask(address));
// Its handler, which Cloudflare requires, says nothing to anybody.
const handler = last === null ? null : await ask('');
// The log line of a read must say what happened, and never which address.
const log = output.join('');
const ok =
  answers.length === REFUSED.length &&
  answers.every((answer) => answer === '{"answer":null}') &&
  handler === '404' &&
  log.includes('refused-address') &&
  !log.includes('169.254.169.254');
if (ok) {
  console.log(
    `[boot-links] PASSED — starts, answers its caller, refuses ${REFUSED.length} addresses`,
  );
} else {
  console.error(`[boot-links] FAILED — answers: ${answers.join(', ')}\n${log.slice(-4000)}`);
}
await stop(ok ? 0 : 1);
