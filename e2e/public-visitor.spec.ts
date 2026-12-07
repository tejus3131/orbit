// The anonymous-visitor contract (#251): a public page must render for
// a caller with NO cookies at all — never redirect to sign-in, never
// loop, never log an error. The session-refusal work made the
// workspace read refuse a dead session positively; that refusal is for
// a client that BELIEVES it is signed in (a mid-use cookie deletion).
// A no-cookie visitor is the app's honest anonymous face: the
// dashboard's signed-out CTA, the sign-in form, the docs, the invite
// page's own handling. Any reader that surfaces the refusal to this
// visitor (an app-wide query consumer like the flag sync, a watch, a
// predownload) turns a public page into a redirect or a console error
// — exactly what this journey forbids.
//
// Every observation is content-based: the URL after the load must be
// the URL asked for, no document load may follow the first, and the
// console must stay clean.
import { expect, test, type Browser } from './support/test';
import { holdFor } from './support/quiet';

/** The public surfaces (#251): the dashboard (public by design — the
 *  signed-out CTA), the sign-in form, contact, the MCP docs, a legal
 *  page, and the invite page's own signed-out handling. */
const PUBLIC_PATHS = [
  '/',
  '/sign-in',
  '/contact',
  '/docs/mcp',
  '/legal/privacy',
  '/invite/not-a-real-token',
] as const;

test('a no-cookie visitor keeps every public page, unredirected and unerrored (#251)', async ({
  browser,
}) => {
  const problems: string[] = [];

  for (const path of PUBLIC_PATHS) {
    // The invite page's own signed-out contract is the documented
    // exception: acceptInvite answers a no-cookie visitor with the
    // sign-in redirect CARRYING THE INVITE as the return path
    // (invites.ts — the page's acceptance flow needs a session), so
    // the journey asserts THAT landing, not "stays". The acceptance
    // call's own wire noise rides its carrier; the app-wide reader
    // leak is pinned by every other row's zero tolerance.
    const isInvite = path.startsWith('/invite/');
    // A brand-new context: zero cookies, zero storage — the visitor
    // who never had a session at all.
    const context = await browser.newContext();
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    let navigationsAfterLoad = 0;
    let loaded = false;
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && loaded) navigationsAfterLoad += 1;
    });

    try {
      await page.goto(path, { waitUntil: 'load' });
      loaded = true;
      // Hydration, the late queries and any (forbidden) document-load
      // redirect land here: a settled page cannot hide behind the
      // settle window.
      await holdFor(page, 1500);

      const landed = new URL(page.url());
      const stayed = landed.pathname === path;
      // The observation record — one line per page in the run output,
      // so a failure shows the whole matrix, not just its own row.
      console.log(
        `[public-visitor] ${path} -> ${landed.pathname}${landed.search}` +
          ` | navigations after load: ${navigationsAfterLoad}` +
          ` | console errors: ${consoleErrors.length}` +
          ` | page errors: ${pageErrors.length}`,
      );

      if (isInvite) {
        // The DESIGNED contract: sign-in, with this invite as the
        // return path — never a bare bounce, never the 401 face.
        if (landed.pathname !== '/sign-in' || landed.searchParams.get('next') !== path)
          problems.push(
            `${path}: landed on ${landed.pathname}${landed.search}, expected sign-in carrying the invite`,
          );
        if (navigationsAfterLoad > 1)
          problems.push(`${path}: ${navigationsAfterLoad} navigations after load (redirect loop?)`);
      } else {
        if (!stayed) problems.push(`${path}: redirected to ${landed.pathname}`);
        if (navigationsAfterLoad > 0)
          problems.push(
            `${path}: ${navigationsAfterLoad} navigation(s) after load (redirect loop?)`,
          );
        for (const text of consoleErrors) problems.push(`${path}: console error: ${text}`);
      }
      for (const text of pageErrors) problems.push(`${path}: page error: ${text}`);
    } finally {
      await context.close();
    }
  }

  expect(problems, problems.join('\n')).toEqual([]);
});
