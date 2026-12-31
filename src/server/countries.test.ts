import { beforeEach, expect, it, vi } from 'vitest';

const { evaluate, sendEvents } = vi.hoisted(() => ({ evaluate: vi.fn(), sendEvents: vi.fn() }));
vi.mock('virtual:solid-env/server', () => ({
  env: { POSTHOG_HOST: 'https://ph.test', POSTHOG_KEY: 'k' },
}));
vi.mock('../lib/flags/provider', () => ({ posthogEvaluateFlags: evaluate }));
vi.mock('./events', () => ({ sendEvents }));
vi.mock('./supabase', () => ({ createSupabaseRequestClient: vi.fn() }));

import { countryGate, isOpenIn } from './countries';

const visit = async (path: string, country: string | null, agent = 'Mozilla/5.0') => {
  const headers = new Headers({ 'user-agent': agent });
  if (country) headers.set('cf-ipcountry', country);
  const event = { request: new Request(`https://x.test${path}`, { headers }), locals: {} } as {
    request: Request;
    locals: { closedCountry?: string };
  };
  const response = (await countryGate(
    event as never,
    (() => new Response('in')) as never,
  )) as Response;
  return { to: response.headers.get('location'), closed: event.locals.closedCountry };
};

beforeEach(() => {
  vi.clearAllMocks();
  evaluate.mockResolvedValue({});
});

it.each(['IN', 'US', 'GB', null])('%s is open, whatever PostHog says', async (country) => {
  evaluate.mockRejectedValue(new Error('away'));
  for (const path of ['/', '/home', '/auth']) {
    expect(await visit(path, country)).toEqual({ to: null, closed: undefined });
  }
  expect(evaluate).not.toHaveBeenCalled();
});

it.each([
  '/',
  '/home',
  '/w/1/b/2',
  '/invite/x',
  '/mcp/authorize',
  '/welcome',
  '/blog',
  '/docs/mcp',
])('%s is closed elsewhere', async (path) => {
  expect(await visit(path, 'DE')).toEqual({ to: '/unavailable', closed: 'DE' });
});

it.each([
  '/unavailable',
  '/auth',
  '/auth/confirm',
  '/privacy',
  '/terms',
  '/usage-data',
  '/contact',
  '/home/data',
  '/unsubscribe/x',
  '/api/mcp',
  '/.well-known/oauth-protected-resource',
  '/_server/data/getMe',
  '/assets/app.js',
])('%s still answers there, and knows where it is', async (path) => {
  expect(await visit(path, 'DE')).toEqual({ to: null, closed: 'DE' });
});

it('counts people who were turned away, not programs', async () => {
  await visit('/', 'DE');
  expect(sendEvents).toHaveBeenCalledWith([
    { event: 'country_blocked', properties: { country: 'DE', route: 'landing' } },
  ]);
  await visit('/', 'DE', 'Googlebot/2.1');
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
