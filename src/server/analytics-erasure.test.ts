import { beforeEach, expect, it, vi } from 'vitest';

const { rpc, env } = vi.hoisted(() => ({
  rpc: vi.fn(),
  env: { POSTHOG_ERASE_KEY: 'key', POSTHOG_PROJECT_ID: '1' } as Record<string, string | undefined>,
}));
vi.mock('virtual:solid-env/server', () => ({ env }));
vi.mock('./supabase', () => ({ createSupabaseServiceClient: () => ({ rpc }) }));

const post = vi.fn();
const HOUR = 60 * 60_000;
let now = 10 * HOUR;
const { maybeEraseAnalytics } = await import('./analytics-erasure');

beforeEach(() => {
  vi.clearAllMocks();
  now += HOUR;
  env.POSTHOG_ERASE_KEY = 'key';
  vi.stubGlobal('fetch', post);
  rpc.mockImplementation(async (name: string) => ({
    data: name === 'claim_analytics_erasures' ? ['a', 'b'] : null,
  }));
  post.mockResolvedValue(new Response(null, { status: 202 }));
});

it('erases the people, their events and their recordings, then forgets the ids', async () => {
  await maybeEraseAnalytics(now);
  expect(post.mock.calls[0]![0]).toBe('https://us.posthog.com/api/projects/1/persons/bulk_delete/');
  expect(JSON.parse(post.mock.calls[0]![1].body)).toEqual({
    distinct_ids: ['a', 'b'],
    delete_events: true,
    delete_recordings: true,
  });
  expect(rpc).toHaveBeenLastCalledWith('finish_analytics_erasures', { p_account_ids: ['a', 'b'] });
});

it('keeps the ids when PostHog refuses or is away', async () => {
  post.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await maybeEraseAnalytics(now);
  post.mockRejectedValueOnce(new Error('offline'));
  await maybeEraseAnalytics((now += HOUR));
  expect(rpc).not.toHaveBeenCalledWith('finish_analytics_erasures', expect.anything());
});

it('claims nothing without a key, and asks at most twice an hour', async () => {
  env.POSTHOG_ERASE_KEY = undefined;
  await maybeEraseAnalytics(now);
  expect(rpc).not.toHaveBeenCalled();
  env.POSTHOG_ERASE_KEY = 'key';
  await maybeEraseAnalytics(now);
  await maybeEraseAnalytics(now + 1000);
  expect(post).toHaveBeenCalledTimes(1);
});
