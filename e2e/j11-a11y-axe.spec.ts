// J11: the automated accessibility sweep (card #163) — axe-core over
// every page the journeys reach, in the state the journeys see it: the
// public pages signed out, the app pages signed in. Serious and
// critical violations fail the sweep unless they are allow-listed
// (e2e/support/a11y.ts — an entry is a bug on the record, and the list
// may only shrink). j8-landmarks holds the document's shape by hand;
// this sweep hands each page to axe and holds everything axe can
// check: names, labels, roles, contrast, alt text.
//
// Two things are deliberately out of the sweep (the reasoning is in
// docs/standards/accessibility.md): the invite page's ACCEPTING state —
// accepting a real invite mutates workspace membership, j5 owns that
// flow, and the route component is swept here through its unknown-token
// error card — and visual-regression snapshots, which are
// platform-dependent (the card's second half).
import { expect, test, type Page } from './support/test';

import { expectPageAccessible } from './support/a11y';
import { gotoHydrated } from './support/board';
import { authorizeUrl, exchangeCode, pkce } from './support/mcp-client';
import { localStack } from './support/stack';
import { BOARDS, TAGS, TEAMS, USERS, WORKSPACE_ALPHA, authFile } from './support/seed';

/** One page in the sweep: the route to load, `ready` proves the real
 *  content painted (not the loading shell — axe must judge the page a
 *  person reads), and `key` is the route pattern the allow-list is
 *  written against. */
type SweptPage = {
  key: string;
  route: string;
  ready: (page: Page) => Promise<void>;
};

/** The pages everyone can reach — swept signed out, which is how the
 *  public (and the search engine) sees them. */
const PUBLIC_PAGES: SweptPage[] = [
  {
    key: '/auth',
    route: '/auth',
    ready: async (page) => {
      await expect(page.getByLabel('Email')).toBeVisible();
    },
  },
  {
    key: '/contact',
    route: '/contact',
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText('Contact');
    },
  },
  {
    key: '/terms',
    route: '/terms',
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText('Terms of Service');
    },
  },
  {
    key: '/privacy',
    route: '/privacy',
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText('Privacy');
    },
  },
  {
    key: '/docs/mcp',
    route: '/docs/mcp',
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText('Connect your AI agents');
    },
  },
  {
    // The 404 shell (j8 covers the same unknown path): a real route a
    // stale link lands anyone on.
    key: '/no-such-route',
    route: '/no-such-route',
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    },
  },
];

/** The signed-in app pages the journeys traverse (j0-j8, r126, #118),
 * swept as the workspace owner. */
const APP_PAGES: SweptPage[] = [
  {
    key: '/home',
    route: '/home',
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Needs you' })).toBeVisible();
    },
  },
  {
    key: '/w/:workspaceId',
    route: `/w/${WORKSPACE_ALPHA}`,
    ready: async (page) => {
      // The boards list and the activity feed both name the board.
      await expect(
        page.locator('main').getByRole('link', { name: 'Roadmap' }).first(),
      ).toBeVisible();
    },
  },
  {
    key: '/b/:boardId',
    route: `/b/${BOARDS.roadmap}`,
    ready: async (page) => {
      await expect(page.locator('article[data-card]').first()).toBeVisible();
    },
  },
  {
    key: '/home/profile',
    route: '/home/profile',
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText('Your account');
    },
  },
  {
    key: '/search',
    route: '/search',
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText('Search cards');
    },
  },
  {
    key: '/u/:userId',
    route: `/u/${USERS.olivia}`,
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText('Olivia Owner');
    },
  },
  {
    key: '/w/:workspaceId/people',
    route: `/w/${WORKSPACE_ALPHA}/people`,
    ready: async (page) => {
      await expect(page.locator('main li').filter({ hasText: 'Mia Member' })).toBeVisible();
    },
  },
  {
    key: '/w/:workspaceId/tags',
    route: `/w/${WORKSPACE_ALPHA}/tags`,
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Tags', exact: true })).toBeVisible();
    },
  },
  {
    key: '/w/:workspaceId/tags/:tagId',
    route: `/w/${WORKSPACE_ALPHA}/tags/${TAGS.perf.id}`,
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText(`#${TAGS.perf.name}`);
    },
  },
  {
    key: '/t/:teamId',
    route: `/t/${TEAMS.platform}`,
    ready: async (page) => {
      await expect(page.locator('h1')).toContainText('@Platform');
    },
  },
  {
    // The invite route's error card (an unknown token renders the same
    // route component; the accepting state is j5's, and mutates
    // membership — see the header).
    key: '/invite/:token',
    route: '/invite/unknown-token-axe',
    ready: async (page) => {
      await expect(page.getByText('Invitation problem')).toBeVisible();
    },
  },
  {
    // The MCP consent page, parameterized like a real client's request
    // (j2's shape): merely loading it mints nothing.
    key: '/mcp/authorize',
    route: authorizeUrl('http://localhost:3000', {
      clientId: 'e2e-axe-sweep',
      redirectUri: 'http://localhost:45123/callback',
      challenge: pkce().challenge,
      state: 'axe',
    }),
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: /wants access/ })).toBeVisible();
    },
  },
];

async function sweep(page: Page, pages: SweptPage[]): Promise<void> {
  for (const { key, route, ready } of pages) {
    await test.step(key, async () => {
      await gotoHydrated(page, route);
      await ready(page);
      await expectPageAccessible(page, key);
    });
  }
}

test('the public pages pass axe signed out', async ({ browser }) => {
  // A fresh context, no storage state: how the public pages meet the
  // world. (Explicit context — a file-level test.use would leak the
  // owner's session into this sweep too.)
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await sweep(page, PUBLIC_PAGES);
  await context.close();
});

test('the app pages pass axe signed in', async ({ browser }) => {
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  // The dashboard needs a current workspace (j0's `ob_ws` cookie) to
  // show boards instead of the workspace picker.
  await context.addCookies([
    { name: 'ob_ws', value: WORKSPACE_ALPHA, url: 'http://localhost:3000', sameSite: 'Lax' },
  ]);
  await sweep(page, APP_PAGES);
  await context.close();
});

test('the MCP connection page passes axe (a PAT minted through the real consent flow)', async ({
  browser,
}) => {
  // The page is reachable only through the consent→exchange flow, whose
  // token endpoint is the MCP edge function (`supabase start`'s edge
  // runtime serves it — supabase/config.toml [functions.mcp]). On a
  // machine where the runtime is down the probe would fail for
  // environmental reasons, so the sweep checks it first and skips
  // honestly rather than reporting a fake a11y failure.
  const edgeUp = await fetch(new URL('/api/mcp/token', 'http://localhost:3000'), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=authorization_code',
    signal: AbortSignal.timeout(3_000),
  })
    .then((res) => res.status < 500)
    .catch(() => false);
  test.skip(!edgeUp, 'the MCP edge function is not serving locally — nothing to exchange');

  // j2 reaches /connection/:tokenId through the profile's Manage link;
  // the sweep mints its own probe connection the same way — including
  // the code exchange, the step that actually creates the token row
  // the profile lists — scans the manage page, and deletes the probe
  // in finally (the seed database is shared: nothing this sweep owns
  // may outlive it).
  const run = Date.now().toString(36);
  const app = 'http://localhost:3000';
  const redirectUri = 'http://localhost:45123/callback';
  const connectionName = `E2E axe sweep ${run}`;
  const { verifier, challenge } = pkce();
  const context = await browser.newContext({
    storageState: authFile('owner'),
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await page.route(`${redirectUri}*`, (route) =>
    route.fulfill({ contentType: 'text/html', body: 'fake client callback' }),
  );
  try {
    await gotoHydrated(
      page,
      authorizeUrl(app, {
        clientId: `e2e-axe-${run}`,
        redirectUri,
        challenge,
        state: `state-${run}`,
      }),
    );
    await page.getByPlaceholder('e.g. VS Code').fill(connectionName);
    await page.getByRole('button', { name: 'Allow access' }).click();
    await page.waitForURL((url) => url.origin === 'http://localhost:45123');
    const exchanged = await exchangeCode(app, {
      code: new URL(page.url()).searchParams.get('code') ?? '',
      verifier,
      clientId: `e2e-axe-${run}`,
      redirectUri,
    });
    expect(exchanged.ok, 'the consent flow minted the probe PAT').toBe(true);

    await gotoHydrated(page, '/home/agents');
    await page.getByRole('link', { name: new RegExp(`${connectionName}.*Manage`) }).click();
    await expect(page.getByRole('heading', { name: connectionName })).toBeVisible();
    await expectPageAccessible(page, '/home/agents/:tokenId');
  } finally {
    await context.close().catch(() => {});
    // Quiet on failure — the sweep's error is the report; no verify on
    // success — a leftover row would never break a later journey
    // anyway. The secret key rides the apikey header only (AGENTS.md).
    try {
      const { apiUrl, secretKey } = localStack();
      await fetch(
        `${apiUrl}/rest/v1/api_tokens?name=like.${encodeURIComponent('E2E axe sweep%')}`,
        { method: 'DELETE', headers: { apikey: secretKey } },
      ).catch(() => {});
    } catch {
      // the stack lookup itself failed — nothing to clean up against
    }
  }
});
