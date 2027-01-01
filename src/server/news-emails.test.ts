import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc, update, text } = vi.hoisted(() => ({
  rpc: vi.fn(),
  update: vi.fn(() => ({ eq: async () => ({}) })),
  text: { subject: 'New', html: '<a href="{{unsubscribe}}">', plain: 'Stop: {{unsubscribe}}' },
}));
vi.mock('virtual:solid-env/server', () => ({ env: { RESEND_API_KEY: 'k', RESEND_FROM: 'o@x' } }));
const emailSent = vi.hoisted(() => vi.fn());
vi.mock('./events', () => ({ emailSent }));
vi.mock('./logger', () => ({ serverLog: vi.fn() }));
vi.mock('./supabase', () => ({
  createSupabaseServiceClient: () => ({
    rpc,
    from: () => ({
      update,
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: text }) }) }),
    }),
  }),
}));

import { sendNewsEmail } from './news-emails';

const post = vi.fn();
const people = [
  { delivery_id: 'id-1', address: 'a@x' },
  { delivery_id: 'id-2', address: 'b@x' },
];
const body = (call: number) => JSON.parse(post.mock.calls[call]![1].body);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', post);
  post.mockImplementation(async () => new Response('{}'));
  rpc.mockImplementation(async (name: string) => ({
    data: name === 'claim_news_email' ? people : false,
  }));
});

describe('sendNewsEmail', () => {
  it('writes to one person at a time, each with their own link to stop', async () => {
    expect(await sendNewsEmail('release-1.0.0')).toEqual({ sent: 2, failed: false });
    expect(body(1).to).toEqual(['b@x']);
    expect(body(1).text).toMatch(/\/unsubscribe\/id-2$/);
    expect(body(1).headers['List-Unsubscribe']).toMatch(/\/api\/emails\/unsubscribe\/id-2>$/);
    expect(post.mock.calls[1]![1].headers['Idempotency-Key']).toBe('id-2');
    expect(rpc).toHaveBeenCalledWith('finish_news_email', { p_delivery: 'id-2' });
  });

  it('stops at the first refusal and leaves that person for later', async () => {
    post.mockImplementationOnce(async () => new Response('{}', { status: 429 }));
    expect(await sendNewsEmail('release-1.0.0')).toEqual({ sent: 0, failed: true });
    expect(post).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalledWith('finish_news_email', expect.anything());
    expect(emailSent.mock.calls).toEqual([['news', false, 429]]);
  });

  it('goes on after an address that can never get it', async () => {
    post.mockImplementationOnce(async () => new Response('{}', { status: 422 }));
    expect(await sendNewsEmail('release-1.0.0')).toEqual({ sent: 2, failed: false });
  });

  it('takes the email whose turn it is when none is named', async () => {
    rpc.mockResolvedValueOnce({ data: 'policy-2030-01-01' });
    expect(await sendNewsEmail(null)).toEqual({ sent: 2, failed: false });
    expect(rpc).toHaveBeenCalledWith('claim_news_email', {
      p_key: 'policy-2030-01-01',
      p_limit: 10,
    });
    rpc.mockResolvedValueOnce({ data: null });
    expect(await sendNewsEmail(null)).toEqual({ sent: 0, failed: false });
  });

  it('sends the test copy to our own address and to nobody else', async () => {
    rpc.mockResolvedValueOnce({ data: true });
    expect(await sendNewsEmail('release-1.0.0')).toEqual({ sent: 1, failed: false });
    expect(post).toHaveBeenCalledTimes(1);
    expect(body(0).to[0]).toMatch(/^support@/);
    expect(body(0).subject).toBe('[Test] New');
    expect(update).not.toHaveBeenCalled();
  });

  it('does not count a test copy that was refused', async () => {
    rpc.mockResolvedValueOnce({ data: true });
    post.mockImplementationOnce(async () => new Response('{}', { status: 403 }));
    expect(await sendNewsEmail('release-1.0.0')).toEqual({ sent: 0, failed: true });
    expect(update).toHaveBeenCalledWith({ tested_at: null });
  });
});
