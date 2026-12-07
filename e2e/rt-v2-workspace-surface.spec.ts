// Card #291's journey: with rt_v2_workspace on (forced deterministically —
// this project runs against its own flag-on server on :3002, whose
// POSTHOG_* env points at a mock /flags stand-in serving
// WORKSPACE_FLAG_VALUES; see playwright.config.ts), the workspace
// surfaces — the members roster, the pending invites, the tag hub and
// the team page — fold live changes from the workspace topic through
// the v2 transport into the ONE durable detail stream. An observer's
// page watches an owner's writes arrive in-frame with ZERO full
// workspace-detail reads after its initial load settles: each step is
// asserted within a 10 s window, well under the engine's 20 s poll
// period, so no change could have arrived via a poll-and-refetch — the
// fold (and the transport's targeted reads for notices) is the only
// propagation path. The verdict counts getWorkspaceSnapshot /
// getWorkspaceDetail reads — with ONE designed exception per burst: a
// version change rotates the topic (A4, the poll is the truth), the
// rejoin re-arms the stream, and the engine's refreshOnJoin (#251)
// re-lands ONE full snapshot to close the missed-echo window. Both
// engines' equivalent reads are revision-gated (0032 the board's,
// 0132 the workspace's — #308): a quiet tick's cursor read is not a
// detail read. So each journey asserts:
// propagation in-frame within 10 s windows (far under the 20 s poll —
// no change waited on a cadence refetch), and at most one
// workspace-detail read in the measured window, which the rotation
// refresh owns.
// The role change runs on a member this journey creates and removes:
// promoting a seeded one deletes their board grants.
// Restoration: the invite is undone in-journey; the
// created tag and team are left — their names carry the run id, so
// reruns never collide (j6's precedent).
import { expect, test, type Browser, type Page } from '@playwright/test';

import { gotoHydrated } from './support/board';
import { createTempMember } from './support/fixtures';
import { authFile, WORKSPACE_ALPHA } from './support/seed';

test.use({ storageState: authFile('admin') });
test.use({ viewport: { width: 1440, height: 900 } });

const membersPath = `/w/${WORKSPACE_ALPHA}/members`;
const tagsPath = `/w/${WORKSPACE_ALPHA}/tags`;

/** A page in its own context (its own socket, its own flags evaluation). */
async function pageAs(browser: Browser, state: string): Promise<Page> {
  const context = await browser.newContext({
    storageState: state,
    serviceWorkers: 'block',
  });
  return context.newPage();
}

/** The workspace-detail reads (the full re-reads the criterion counts).
 *  Both the engine's one-shot snapshot and the offline shell's wrapped
 *  read share loadWorkspaceDetail underneath — any of them is a full
 *  re-read. */
const DETAIL_READ =
  /\/_server\/data\/(getWorkspaceSnapshot|getWorkspaceDetail|readWorkspaceDetail)/;

/** The poll's tick signal (#308): the standing 20s poll's first read is
 *  the tiny getWorkspaceRevision cursor (its refresh is revision-gated),
 *  and the full detail read runs only when the revision moved — either
 *  response marks one tick. The verdict (detailReads) still counts only
 *  FULL detail reads: the cursor read is drift noise, never a re-read. */
const POLL_TICK =
  /\/_server\/data\/(getWorkspaceRevision|getWorkspaceSnapshot|getWorkspaceDetail|readWorkspaceDetail)/;

/** Collect the observer's workspace-detail read URLs from `start` on. */
function detailReads(page: Page): () => string[] {
  const seen: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (request.resourceType() === 'websocket') return;
    if (DETAIL_READ.test(url)) seen.push(url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]!);
  });
  return () => seen;
}

/** The flag-on marker: the v2 transport's topic-version read — only the
 *  rt module issues it, and only when enabled; flag off never sees it. */
function topicVersionReads(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.url().includes('realtime_topic_versions')) count += 1;
  });
  return () => count;
}

/** Wait for the observer's NEXT poll tick (the revision cursor read, or
 *  a full detail read when a tick's cursor had moved) after `start` —
 *  one tick of the standing 20 s poll (engine poll, or a transport D3
 *  resnapshot). The zero-read window opens right after it, so the
 *  standing cadence cannot fire inside the window. */
function waitForPollTick(page: Page): Promise<void> {
  return page
    .waitForResponse((res) => POLL_TICK.test(res.url()), { timeout: 45_000 })
    .then(() => undefined);
}

/** Open the observer on a workspace surface: hydrate, wait for the
 *  initial detail read, confirm the v2 transport armed, let the open
 *  burst settle (hydration's pulls land in the first ~2 s), then wait
 *  out one poll tick. The returned collector starts AFTER the tick:
 *  from here on, every workspace-detail read is propagation-caused and
 *  fails the run. */
async function openObserver(page: Page, path: string): Promise<() => string[]> {
  const marker = topicVersionReads(page);
  const initialRead = page.waitForResponse((res) => DETAIL_READ.test(res.url()), {
    timeout: 30_000,
  });
  await gotoHydrated(page, path);
  await initialRead;
  await expect
    .poll(() => marker(), {
      timeout: 15_000,
      message: 'the v2 transport read the topic version (the flag-on marker)',
    })
    .toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(3_000);
  await waitForPollTick(page);
  return detailReads(page);
}

test('members: a role change rides the topic with zero workspace-detail reads', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  // Adam (admin) observes; Olivia (owner) writes. The admin's roster
  // renders the member's role as a live <select> on both sides.
  const member = createTempMember(WORKSPACE_ALPHA);
  try {
    const select = `select[aria-label="Role for ${member.name}"]`;
    const observerSelect = page.locator(select);
    const reads = await openObserver(page, membersPath);

    const olivia = await pageAs(browser, authFile('owner'));
    await gotoHydrated(olivia, membersPath);
    const oliviaSelect = olivia.locator(select);

    await test.step('promote the member to admin', async () => {
      await oliviaSelect.selectOption('admin', { timeout: 10_000 });
      // The observer's roster row repaints from the folded member row.
      await expect(observerSelect).toHaveValue('admin', { timeout: 10_000 });
    });

    await test.step('demote them again', async () => {
      await oliviaSelect.selectOption('member', { timeout: 10_000 });
      await expect(observerSelect).toHaveValue('member', { timeout: 10_000 });
    });

    await page.waitForTimeout(1_500);
    const observed = reads();
    // ≤1: the version-rotation refresh's single re-land (see the header).
    expect(
      observed.length,
      `workspace-detail reads during propagation: ${observed.join(' | ')}`,
    ).toBeLessThanOrEqual(1);
    await olivia.context().close();
  } finally {
    member.remove();
  }
});

test('members: an invite created and revoked rides the topic with zero workspace-detail reads', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const run = `rtv2-${Date.now() % 100000}`;
  const email = `${run}@example.test`;
  // Adam (admin) sees the pending invitations; Olivia (owner) manages them.
  const reads = await openObserver(page, membersPath);

  const olivia = await pageAs(browser, authFile('owner'));
  await gotoHydrated(olivia, membersPath);

  await test.step('invite a teammate', async () => {
    await olivia.getByPlaceholder('teammate@company.com').fill(email);
    await olivia.getByRole('button', { name: 'Invite', exact: true }).click();
    // The observer's pending list gains the row — the invite notice's
    // targeted display read may fire (D2), a full detail read may not.
    await expect(page.getByText(email)).toBeVisible({ timeout: 10_000 });
  });

  await test.step('revoke the invite', async () => {
    await olivia
      .locator('li')
      .filter({ hasText: email })
      .getByRole('button', { name: 'Revoke' })
      .click();
    await expect(page.getByText(email)).toHaveCount(0, { timeout: 10_000 });
  });

  await page.waitForTimeout(1_500);
  const observed = reads();
  // ≤1: the version-rotation refresh's single re-land (see the header).
  expect(
    observed.length,
    `workspace-detail reads during propagation: ${observed.join(' | ')}`,
  ).toBeLessThanOrEqual(1);
  await olivia.context().close();
});

test('tags: a create and a rename ride the topic with zero workspace-detail reads', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const run = `rtv2-${Date.now() % 100000}`;
  const name = `rtv2 ${run}`;
  const renamed = `${name} r`;
  // Adam (admin) watches the shared vocabulary; Olivia creates and renames.
  const reads = await openObserver(page, tagsPath);

  const olivia = await pageAs(browser, authFile('owner'));
  await gotoHydrated(olivia, tagsPath);

  let tagHref: string | null = null;
  await test.step('create a tag', async () => {
    await olivia.getByPlaceholder('New tag name…').fill(name);
    await olivia.getByRole('button', { name: 'Create tag' }).click();
    // The observer's vocabulary list gains the chip from the folded tag row.
    const chip = page.locator('a').filter({ has: page.getByText(`#${name}`, { exact: true }) });
    await expect(chip).toBeVisible({ timeout: 10_000 });
    tagHref = await chip.getAttribute('href', { timeout: 10_000 });
  });

  await test.step('rename the tag', async () => {
    await gotoHydrated(olivia, tagHref!);
    await olivia.getByTitle('Rename tag').click({ timeout: 10_000 });
    // Renaming swaps the h1 for a form — the input lives there, not in
    // the heading (the h1-locator hang). Every action bounded: a hang
    // must surface as a timeout with a trace, never stall the journey.
    const input = olivia.locator('form input[maxlength="24"]');
    await input.fill(renamed, { timeout: 10_000 });
    await olivia.getByRole('button', { name: 'Save' }).click({ timeout: 10_000 });
    // The hub re-creates renamed tags under new identities (#243): the
    // new chip appears and the old one is gone — zero reads of her own.
    // Exact text: the old name is a PREFIX of the renamed one.
    await expect(
      page.locator('a').filter({ has: page.getByText(`#${renamed}`, { exact: true }) }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(`#${name}`, { exact: true })).toHaveCount(0);
  });

  await page.waitForTimeout(1_500);
  const observed = reads();
  // ≤1: the version-rotation refresh's single re-land (see the header).
  expect(
    observed.length,
    `workspace-detail reads during propagation: ${observed.join(' | ')}`,
  ).toBeLessThanOrEqual(1);
  await olivia.context().close();
});

test('teams: a create and a membership ride the topic with zero workspace-detail reads', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const run = `rtv2 ${Date.now() % 100000}`;
  const teamName = `rtv2 team ${run}`;
  // Adam (admin) watches the roster and then the team page; Olivia
  // creates the team and adds Mia to it.
  const reads = await openObserver(page, membersPath);

  const olivia = await pageAs(browser, authFile('owner'));
  await gotoHydrated(olivia, membersPath);

  await test.step('create a team', async () => {
    await olivia.getByRole('button', { name: '+ New team' }).click({ timeout: 10_000 });
    await olivia.getByPlaceholder('Backend, Design…').fill(teamName, { timeout: 10_000 });
    await olivia.getByRole('button', { name: 'Create team' }).click({ timeout: 10_000 });
    await expect(olivia.locator('a', { hasText: teamName })).toBeVisible({ timeout: 10_000 });
    // The observer's teams list gains the row from the folded team row.
    // Link-scoped: the author's success toast also names the team.
    await expect(page.locator('a', { hasText: teamName })).toBeVisible({ timeout: 10_000 });
  });

  // The observer moves to the team page — a fresh load, its initial
  // reads outside the second measurement window.
  const teamHref = await page
    .locator('a', { hasText: teamName })
    .first()
    .getAttribute('href', { timeout: 10_000 });
  await gotoHydrated(page, teamHref!);
  // The team page renders the name in its heading (TeamHeader's h1,
  // "@name"), not a link — the wrong surface shape cost the last run.
  await expect(page.getByRole('heading', { name: `@${teamName}` })).toBeVisible({
    timeout: 10_000,
  });
  await page.waitForTimeout(3_000);
  const teamReads = detailReads(page);

  await test.step('add Mia to the team', async () => {
    await gotoHydrated(olivia, teamHref!);
    await olivia
      .getByLabel('Add a member')
      .selectOption({ label: 'Mia Member' }, { timeout: 10_000 });
    await olivia.getByRole('button', { name: 'Add', exact: true }).click({ timeout: 10_000 });
    // The observer's team members list gains Mia from the folded
    // team_member row — no full detail read on her side.
    await expect(page.locator('li').filter({ hasText: 'Mia Member' }).first()).toBeVisible({
      timeout: 10_000,
    });
  });

  await page.waitForTimeout(1_500);
  const observed = teamReads();
  // ≤1: the version-rotation refresh's single re-land (see the header).
  expect(
    observed.length,
    `workspace-detail reads during propagation: ${observed.join(' | ')}`,
  ).toBeLessThanOrEqual(1);
  await olivia.context().close();
});
