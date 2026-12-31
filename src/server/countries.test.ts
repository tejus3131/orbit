import { beforeEach, expect, it, vi } from 'vitest';

const { evaluate, sendEvents, preview } = vi.hoisted(() => ({
  evaluate: vi.fn(),
  sendEvents: vi.fn(),
  preview: { on: false },
}));
vi.mock('virtual:solid-env/server', () => ({
  env: { POSTHOG_HOST: 'https://ph.test', POSTHOG_KEY: 'k' },
}));
vi.mock('../lib/flags/provider', () => ({ posthogEvaluateFlags: evaluate }));
vi.mock('./events', () => ({ sendEvents }));
vi.mock('../routes/playground/guard', () => ({ playgroundEnabled: () => preview.on }));
vi.mock('./supabase', () => ({ createSupabaseRequestClient: vi.fn() }));

import { countryGate, isOpenIn } from './countries';

const visit = async (path: string, country: string | null, more: Record<string, string> = {}) => {
  const headers = new Headers({ 'user-agent': 'Mozilla/5.0', ...more });
  if (country) headers.set('cf-ipcountry', country);
  const event = {
    request: new Request(`https://x.test${path}`, { headers }),
    response: { headers: new Headers() },
    locals: {} as { closedCountry?: string },
  };
  const next = vi.fn(() => new Response('in'));
  const response = (await countryGate(event as never, next as never)) as Response;
  return {
    passed: next.mock.calls.length === 1,
    status: response.status,
    closed: event.locals.closedCountry,
    refused: response.headers.get('X-Orbit-Closed'),
    headers: event.response.headers,
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  preview.on = false;
  evaluate.mockResolvedValue({});
});

it.each(['IN', 'US', 'GB', null])('%s is open, whatever PostHog says', async (country) => {
  evaluate.mockRejectedValue(new Error('away'));
  for (const path of ['/', '/home', '/auth']) {
    expect(await visit(path, country)).toMatchObject({ passed: true, closed: undefined });
  }
  expect(evaluate).not.toHaveBeenCalled();
});

it.each(['/', '/home', '/w/1/b/2', '/privacy', '/blog', '/nope', '/auth', '/api/mcp'])(
  '%s keeps its address elsewhere, and the page knows where it is',
  async (path) => {
    const there = await visit(path, 'DE');
    expect(there).toMatchObject({ passed: true, closed: 'DE' });
    expect(there.headers.get('cache-control')).toContain('no-store');
  },
);

it.each([
  '/_server/data/readMe-242d206c',
  '/_server/signOut-242d206c',
  '/_server/deleteAccount-1f',
])('%s still answers there', async (path) => {
  expect(await visit(path, 'DE')).toMatchObject({ passed: true, closed: 'DE' });
});

it('a sign-in link signs nobody in there', async () => {
  expect(await visit('/auth/confirm?code=x', 'DE')).toMatchObject({ passed: false, status: 302 });
  expect(await visit('/auth/confirm?code=x', 'IN')).toMatchObject({ passed: true });
});

it.each([
  '/_server/signIn-242d206c',
  '/_server/signInWithProvider-242d206c',
  '/_server/data/getBoardSnapshot-1a2b',
  '/_server/createCard-fd8c7578',
  '/_server/createCard-fd8c7578/',
  '/_server/data/somethingNew-00',
  '/_server',
])('%s is refused there, and answers here', async (path) => {
  expect(await visit(path, 'DE')).toMatchObject({ passed: false, status: 403, refused: '1' });
  expect(await visit(path, 'IN')).toMatchObject({ passed: true, refused: null });
});

it('on preview a country can be tried out, but not to get in', async () => {
  expect((await visit('/?country=DE', 'IN')).closed).toBeUndefined();
  preview.on = true;
  const tried = await visit('/?country=DE', 'IN');
  expect(tried.closed).toBe('DE');
  expect(tried.headers.get('set-cookie')).toContain('ob_country=DE');
  expect((await visit('/home', 'IN', { cookie: 'ob_country=DE' })).closed).toBe('DE');
  expect((await visit('/?country=IN', 'IN', { cookie: 'ob_country=DE' })).closed).toBeUndefined();
  expect((await visit('/?country=IN', 'DE')).closed).toBe('DE');
});

it('counts people who were turned away, not programs', async () => {
  await visit('/', 'DE');
  expect(sendEvents).toHaveBeenCalledWith([
    { event: 'country_blocked', properties: { country: 'DE', route: 'landing' } },
  ]);
  await visit('/', 'DE', { 'user-agent': 'Googlebot/2.1' });
  expect(sendEvents).toHaveBeenCalledTimes(1);
});

it('the flag opens one more country, and its answer is kept for a while', async () => {
  evaluate.mockResolvedValue({ 'open-in-country': { enabled: true, variant: null } });
  expect(await isOpenIn('CA', 0)).toBe(true);
  expect(evaluate.mock.calls[0]![0]).toMatchObject({ properties: { country: 'CA' } });
  await isOpenIn('CA', 1000);
  expect(evaluate).toHaveBeenCalledTimes(1);
  evaluate.mockRejectedValue(new Error('away'));
  expect(await isOpenIn('CA', 10 * 60_000)).toBe(true);
  expect(await isOpenIn('FR', 0)).toBe(false);
});

it.each(['XX', 'T1'])('%s names no country: closed, and nobody is asked', async (code) => {
  expect(await isOpenIn(code)).toBe(false);
  expect(evaluate).not.toHaveBeenCalled();
});
