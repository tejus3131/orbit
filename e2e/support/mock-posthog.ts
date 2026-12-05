// The e2e flags stand-in (card #289): a tiny PostHog /flags endpoint the
// webServer's POSTHOG_* env points at, so the flags runtime evaluates the
// registry deterministically — through the REAL evaluation path
// (provider.ts's /flags fetch → evaluate.ts's typing), with no PostHog
// account, no network, and no app-side override mechanism. Every
// registered flag not listed here resolves to its declared fallback,
// exactly as the contract reads a missing value.
import http from 'node:http';

/** The evaluated values the mock always answers with. */
export const E2E_FLAG_VALUES: Record<string, { enabled: boolean; variant: string | null }> = {
  // The card under test: the board surface consumes the board topic.
  rt_v2_board: { enabled: true, variant: null },
};

/** Start the stand-in on a FIXED loopback port: the webServer can be
 *  reused across Playwright runs (reuseExistingServer), and its baked-in
 *  POSTHOG_HOST must keep resolving — an ephemeral port would die with
 *  the config process that picked it. If the port is already serving
 *  (a previous run's mock), reuse it: the answers are static. Unref'd:
 *  it never holds the runner's event loop — the process exit closes it. */
export async function startMockPosthog(): Promise<{ host: string }> {
  const host = `http://127.0.0.1:${process.env.E2E_MOCK_POSTHOG_PORT ?? 43110}`;
  try {
    const probe = await fetch(`${host}/flags?v=2`, {
      method: 'POST',
      body: JSON.stringify({ token: 'probe' }),
    });
    if (probe.ok) return { host }; // already serving
  } catch {
    // not running — start it below
  }
  const port = Number(host.slice(host.lastIndexOf(':') + 1));
  const server = http.createServer((request, response) => {
    if (request.url?.startsWith('/flags')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ flags: E2E_FLAG_VALUES }));
      return;
    }
    // The server's analytics capture posts batches at the same host —
    // answer 200 so the client-side queue drains instead of retrying.
    response.writeHead(200).end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  server.unref();
  return { host };
}
