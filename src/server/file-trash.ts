// Files that were removed, or added and never sent (0178). The database says
// which; only the storage API may delete their bytes.
import { logWarn } from '../lib/logger';
import { createSupabaseServiceClient } from './supabase';

const ASK_EVERY_MS = 10 * 60_000;
let askedAt = 0;

/** Call after answering a request. Never throws. */
export async function maybeClearFiles(now = Date.now()): Promise<void> {
  if (now - askedAt < ASK_EVERY_MS) return;
  askedAt = now;
  try {
    const service = createSupabaseServiceClient();
    const { data } = await service.rpc('claim_file_trash');
    const ids = data ?? [];
    if (ids.length === 0) return;
    const { error } = await service.storage.from('files').remove(ids);
    if (error) {
      logWarn('file-trash', 'refused', { waiting: ids.length });
      return; // claimed again in an hour
    }
    await service.rpc('finish_file_trash', { p_ids: ids });
  } catch {
    // Claimed again in an hour.
  }
}
