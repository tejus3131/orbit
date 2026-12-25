// An agent asks on a card: its person hears of it wherever they are, answers
// on Home without opening the card, and the notice goes on every page.
import { expect, test } from './support/test';

import { gotoHydrated } from './support/board';
import { authFile, WORKSPACE_ALPHA } from './support/seed';
import { stackQuery } from './support/stack';

test.use({ storageState: authFile('owner'), viewport: { width: 1280, height: 800 } });

/** One call as Olivia's agent, the way the MCP function makes it. */
function agent(op: string, args: object): Record<string, string> {
  const [row] = stackQuery(
    `set role service_role; select public.mcp_exec('5eed0000-0000-4000-8000-000000000001', '${op}', '${JSON.stringify(args)}'::jsonb) -> 'data'`,
  ).filter((line) => line.startsWith('{'));
  return JSON.parse(row!) as Record<string, string>;
}

test('a question reaches the person, and Home answers it', async ({ page, context }) => {
  const run = Date.now().toString(36);
  const { board_id } = agent('create_board', {
    name: `E2E waiting ${run}`,
    workspace_id: WORKSPACE_ALPHA,
  });
  const { list_id } = agent('create_list', { board_id, name: 'Queue' });
  const { card_id } = agent('create_card', { list_id, title: `Waiting ${run}` });

  const other = await context.newPage();
  await Promise.all([gotoHydrated(page, '/home'), gotoHydrated(other, `/b/${board_id}`)]);
  const waiting = page.locator(`[data-waiting="${card_id}"]`);
  await expect(page.getByRole('heading', { name: 'Needs you' })).toBeVisible();
  await expect(waiting).toHaveCount(0);

  agent('ask_on_card', {
    card_id,
    question: `Ship ${run}?`,
    choices: ['Ship it', 'Wait'],
    recommended: 'Ship it',
  });
  await expect(waiting.getByText(`Ship ${run}?`)).toBeVisible();
  await expect(other.getByText(/^Your agent needs you on #/)).toBeVisible();

  const sent = page.waitForResponse((res) => /answerQuestion/.test(res.url()));
  await waiting.getByRole('button', { name: /^Ship it/ }).click();
  await expect(waiting).toHaveCount(0);
  expect((await sent).ok()).toBe(true);
  // Read for good, not only on this page.
  await expect
    .poll(() =>
      stackQuery(
        `select count(*) from public.notifications n join public.events e on e.id = n.event_id where e.card_id = '${card_id}' and e.kind = 'waiting' and n.seen_at is null`,
      ),
    )
    .toEqual(['0']);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Needs you' })).toBeVisible();
  await expect(waiting).toHaveCount(0);

  await gotoHydrated(page, `/b/${board_id}?card=${card_id}&tab=comments`);
  await expect(page.getByText('Ship it', { exact: true })).toBeVisible();
});
