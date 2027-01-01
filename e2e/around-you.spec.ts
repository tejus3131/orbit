// "Around you" on a workspace's page: older pages come by themselves, the
// filter stays on top, and Back finds the same place again.
import { expect, test } from './support/test';
import { gotoHydrated } from './support/board';
import { waitForQuiet } from './support/quiet';
import { BOARDS, WORKSPACE_ALPHA, authFile } from './support/seed';
import { stackSql } from './support/stack';

test.use({ storageState: authFile('owner') });

const MARK = 'around-you';
const cleanUp = () => stackSql(`delete from events where detail->>'e2e' = '${MARK}'`);

test.beforeAll(() => {
  cleanUp();
  // Three pages of Mia's cards, one line each: the newest id is the newest.
  stackSql(`
    insert into events (actor_id, kind, entity_type, entity_id, workspace_id, board_id, card_id, detail, created_at)
    select mia.id, 'renamed', 'card', c.id, b.workspace_id, b.id, c.id,
           '{"e2e":"${MARK}"}', now() - (181 - c.n) * interval '1 minute'
    from (select id, row_number() over (order by number) n from cards
          where board_id = '${BOARDS.roadmap}' limit 180) c
    join boards b on b.id = '${BOARDS.roadmap}'
    join teams mia on mia.kind = 'person' and mia.name = 'Mia Member' and mia.workspace_id = b.workspace_id
    order by c.n`);
});
test.afterAll(cleanUp);

for (const size of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`scrolls on without a button, at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}`);
    const area = page.locator('[data-scroll-area="main"]');
    const feed = page.getByRole('region', { name: 'Around you' });
    const rows = feed.locator('[data-scroll-item]');
    const filter = feed.getByRole('group', { name: 'Show' });
    const top = () => area.evaluate((el) => el.scrollTop);
    const fromTop = async () => (await filter.boundingBox())!.y - (await area.boundingBox())!.y;
    await expect(rows.first()).toBeVisible();

    await test.step('older pages come as the end nears', async () => {
      await expect
        .poll(
          async () => {
            await area.evaluate((el) => el.scrollTo(0, el.scrollHeight));
            return rows.count();
          },
          { timeout: 20_000 },
        )
        .toBeGreaterThan(130);
      await expect(feed.getByRole('button', { name: /older/i })).toHaveCount(0);
    });

    await test.step('the filter is still in reach', async () => {
      await expect(filter).toBeInViewport({ ratio: 1 });
      expect(await fromTop()).toBeLessThan(40);
    });

    await test.step('Back returns to the same row', async () => {
      const row = rows.nth(100);
      await row.scrollIntoViewIfNeeded();
      const before = await top();
      await row.click();
      await expect(page).toHaveURL(/\/b\//);
      await page.goBack();
      await expect(rows.nth(100)).toBeInViewport();
      expect(Math.abs((await top()) - before)).toBeLessThan(200);
    });

    await test.step('another filter starts at its start', async () => {
      const before = await top();
      await filter.getByRole('button', { name: 'People' }).click();
      await expect(filter.getByRole('button', { name: 'People' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(await top()).toBeLessThan(before);
      await expect(rows.first()).toBeInViewport();
      expect(await fromTop()).toBeLessThan(40);
    });
  });
}

test('a filter with nothing to show stops asking', async ({ page }) => {
  let asked = 0;
  await gotoHydrated(page, `/w/${WORKSPACE_ALPHA}`);
  await waitForQuiet(page);
  page.on('request', (request) => {
    if (request.url().includes('Activity')) {
      asked += 1;
    }
  });
  const feed = page.getByRole('region', { name: 'Around you' });
  const agents = feed.getByRole('button', { name: 'Agents' });
  await agents.scrollIntoViewIfNeeded();
  await agents.click();
  // The end of the history, the choice to go on, or a list longer than the screen.
  const note = feed.getByText(/That’s everything|Nothing here for this filter|Shown back to/);
  await expect(note.or(feed.locator('[data-scroll-item]').nth(15))).toBeVisible({
    timeout: 20_000,
  });
  await waitForQuiet(page);
  expect(asked).toBeLessThan(8);
});
