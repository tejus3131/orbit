// Orchestrator for the MCP contract suite (card #156): starts
// `supabase functions serve mcp`, waits for it to answer, runs the Deno
// suite, and always stops the server it started — the suite never
// leaves a serve process behind (the local stack is shared).
//
// Used by `pnpm test:mcp` (CI's functions job and local runs) so the
// whole thing is one package script with no inline CI commands.
import { spawn } from 'node:child_process';

const MCP_URL = `${(process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321').replace(/\/+$/, '')}/functions/v1/mcp`;
const SERVE_TIMEOUT_MS = 120_000;

/** Wait until the function answers (any HTTP response means it is up). */
async function waitForServe() {
  const deadline = Date.now() + SERVE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(MCP_URL, { method: 'POST', body: '{}' });
      await res.arrayBuffer();
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return false;
}

const serve = spawn('supabase', ['functions', 'serve', 'mcp'], {
  stdio: ['ignore', 'inherit', 'inherit'],
});

let suiteCode = 1;
try {
  if (!(await waitForServe())) {
    console.error(
      `[mcp-contract] serve did not answer on ${MCP_URL} within ${SERVE_TIMEOUT_MS / 1000}s`,
    );
    serve.kill('SIGTERM');
    process.exit(1);
  }
  const suite = spawn('deno', ['run', '-A', 'supabase/tests/mcp_contract/mod.ts'], {
    stdio: 'inherit',
  });
  suiteCode = await new Promise((resolve) => suite.on('exit', (code) => resolve(code ?? 1)));
} finally {
  serve.kill('SIGTERM');
  // The CLI spawns the edge runtime as a child; SIGTERM stops it, but a
  // stubborn process must not outlive the run — wait, then force.
  const stopped = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 5000);
    serve.on('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
    if (serve.exitCode !== null) {
      clearTimeout(timer);
      resolve(true);
    }
  });
  if (!stopped) serve.kill('SIGKILL');
}
process.exit(suiteCode);
