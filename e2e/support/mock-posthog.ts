// The e2e flags stand-in (card #289): a tiny PostHog /flags endpoint the
// FLAG-ON server's POSTHOG_* env points at (playwright.config.ts's
// :3100 webServer), so the flags runtime evaluates the registry
// deterministically — through the REAL evaluation path (provider.ts's
// /flags fetch → evaluate.ts's typing), with no PostHog account, no
// network, and no app-side override mechanism. Every registered flag
// not listed here resolves to its declared fallback, exactly as the
// contract reads a missing value.
//
// The forcing is SCOPED to the card #289 board-surface journey's
// signed-in viewer. The provider sends the authenticated user's UUID as
// the evaluation's distinct_id (src/lib/flags/provider.ts), so the mock
// keys the forced values on it. Only the :3100 server reads this mock —
// the default suite's server carries no POSTHOG_* env at all — so no
// other journey can see a forced value: the default suite exercises the
// flag-off surface, byte-identical to preview (A7). Forcing the default
// server instead was tried and was wrong: the offline and refetch
// journeys sign in as the member seat, and a flag-on board surface
// there broke the offline reconnect contract (the Offline chip's
// status source is the v1 wire — a known flag-on gap, recorded on the
// card).
import http from 'node:http';

import { USERS } from './seed';

/** The evaluated values the mock answers with — for the forced viewer
 *  only (below). */
export const E2E_FLAG_VALUES: Record<string, { enabled: boolean; variant: string | null }> = {
  // The card under test: the board surface consumes the board topic.
  rt_v2_board: { enabled: true, variant: null },
};

/** Card #291's flag-on answers: the workspace-surface journey's OWN
 *  mock (a second instance on its own port) answers with these —
 *  rt_v2_workspace forced on, every other registered flag at its
 *  declared fallback — for that journey's two seats (the admin observer
 *  and the owner actor) and nobody else. */
export const WORKSPACE_FLAG_VALUES: Record<string, { enabled: boolean; variant: string | null }> = {
  rt_v2_workspace: { enabled: true, variant: null },
};

/** The distinct_id the forced values answer for: the rt v2 board-
 *  surface journey's primary viewer (Mia, the seeded member — its
 *  storageState is authFile('member')). */
const FORCED_FOR_DISTINCT_ID = USERS.mia;

/** The distinct_ids the workspace journey's mock forces for: its admin
 *  observer, owner actor, and the inbox journey's invitee (Bea — her
 *  contexts must evaluate the flag ON for the accept-elsewhere leg to
 *  ride the personal topic, card #293). */
export const WORKSPACE_FORCED_IDS = [USERS.adam, USERS.olivia, USERS.bea];

/** Start the stand-in on a FIXED loopback port: the webServer can be
 *  reused across Playwright runs (reuseExistingServer), and its baked-in
 *  POSTHOG_HOST must keep resolving — an ephemeral port would die with
 *  the config process that picked it. If the port is already serving
 *  (a previous run's mock), reuse it: the answers are static. Unref'd:
 *  it never holds the runner's event loop — the process exit closes it.
 *  Card #291 parameterizes the same mechanism: values, forced ids and
 *  port, with the board journey's answers as the defaults — one
 *  identity-keyed scoping shape, two instances. */
export async function startMockPosthog(
  values: Record<string, { enabled: boolean; variant: string | null }> = E2E_FLAG_VALUES,
  forcedFor: readonly string[] = [FORCED_FOR_DISTINCT_ID],
  port = Number(process.env.E2E_MOCK_POSTHOG_PORT ?? 43110),
): Promise<{ host: string }> {
  const host = `http://127.0.0.1:${port}`;
  try {
    const probe = await fetch(`${host}/flags?v=2`, {
      method: 'POST',
      body: JSON.stringify({ token: 'probe' }),
    });
    if (probe.ok) return { host }; // already serving
  } catch {
    // not running — start it below
  }
  const server = http.createServer((request, response) => {
    if (request.url?.startsWith('/flags')) {
      // The identity rides the POST body (provider.ts's contract). An
      // unreadable body evaluates as anonymous — the fallbacks.
      let raw = '';
      request.on('data', (chunk) => {
        raw += chunk;
      });
      request.on('end', () => {
        let distinctId: unknown = null;
        try {
          distinctId = JSON.parse(raw)?.distinct_id ?? null;
        } catch {
          // fall through — the fallbacks answer
        }
        const flags =
          typeof distinctId === 'string' && forcedFor.includes(distinctId) ? values : {};
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ flags }));
      });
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
