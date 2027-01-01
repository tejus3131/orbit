import { beforeEach, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({
  createSupabaseServiceClient: () => ({ rpc, storage: { from: () => ({ remove }) } }),
}));
vi.mock('../lib/logger', () => ({ logWarn: vi.fn() }));

import { maybeClearFiles } from './file-trash';

let now = 1_800_000_000_000;
beforeEach(() => {
  now += 60 * 60_000;
  rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === 'claim_file_trash' ? ['a', 'b'] : null,
  }));
  remove.mockReset().mockResolvedValue({ error: null });
});

it('deletes the bytes, then forgets them', async () => {
  await maybeClearFiles(now);
  expect(remove).toHaveBeenCalledWith(['a', 'b']);
  expect(rpc).toHaveBeenLastCalledWith('finish_file_trash', { p_ids: ['a', 'b'] });
  await maybeClearFiles(now + 60_000);
  expect(remove).toHaveBeenCalledOnce();
});

it('keeps them on the list when storage refuses', async () => {
  remove.mockResolvedValue({ error: { message: 'no' } });
  await maybeClearFiles(now);
  expect(rpc).toHaveBeenCalledOnce();
});
