// The two tools a "nothing was re-read" journey needs, so that its
// counting window does not depend on how fast the machine is.
import { expect, type Page, type Request } from '@playwright/test';

/** The app's timer-driven reads: the 20 s durable poll and the 30 s and
 *  60 s topic-version polls (src/lib/sync/engine-timings.ts, src/lib/rt).
 *  The realtime socket's own heartbeat (25 s) is not among them. */
const POLL_PERIODS = [20_000, 30_000, 60_000];

/** Switch the page's background polls off, for every later load. Call it
 *  BEFORE the first navigation. A poll that fires inside a counting window
 *  looks exactly like a refetch the write caused, and with the polls off a
 *  change can only arrive over the live wire. */
export async function muteBackgroundPolls(page: Page): Promise<void> {
  await page.addInitScript((periods) => {
    const native = window.setInterval.bind(window);
    window.setInterval = ((handler: TimerHandler, ms?: number, ...args: unknown[]) =>
      periods.includes(ms ?? 0)
        ? native(() => {}, ms)
        : native(handler, ms, ...args)) as typeof window.setInterval;
  }, POLL_PERIODS);
}

/** Wait until the page has sent and received no app request for
 *  `quietMs`: use it instead of a fixed sleep before counting requests or
 *  reading a baseline. The default outlasts the 2.5 s refresh the app
 *  runs after joining a live topic (src/lib/join-refresh.ts). */
export async function waitForQuiet(page: Page, quietMs = 3_000): Promise<void> {
  const pending = new Set<Request>();
  let last = Date.now();
  const ours = (request: Request) =>
    request.resourceType() !== 'websocket' &&
    (request.url().includes('/_server/') || request.url().includes(':54321'));
  const started = (request: Request) => {
    if (!ours(request)) return;
    pending.add(request);
    last = Date.now();
  };
  const ended = (request: Request) => {
    if (!ours(request)) return;
    pending.delete(request);
    last = Date.now();
  };
  page.on('request', started);
  page.on('requestfinished', ended);
  page.on('requestfailed', ended);
  try {
    await expect
      .poll(() => pending.size === 0 && Date.now() - last >= quietMs, {
        timeout: 45_000,
        intervals: [200],
        message: 'the page never went quiet',
      })
      .toBe(true);
  } finally {
    page.off('request', started);
    page.off('requestfinished', ended);
    page.off('requestfailed', ended);
  }
}

/** A deliberate pause, for the two cases where time itself is the point:
 *  giving something that must NOT happen the chance to happen before
 *  asserting it did not, and spacing calls a server rate-limits. Never use
 *  it to wait for something to load: that is `waitForQuiet` or an
 *  assertion. */
export async function holdFor(page: Page, ms: number): Promise<void> {
  await page.waitForTimeout(ms);
}
