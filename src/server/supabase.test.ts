// @vitest-environment node
// The service client's build contract (card #125 review): it must
// construct OUTSIDE a request too. pushToUsers and the notification
// fan-out build it from realtime triggers, where no request event
// exists — before #125 this never threw, and a throw there would
// silently drop pushes. Outside a request: no throw, and no
// Server-Timing fetch wrap (nothing to feed).
import { describe, expect, it } from 'vitest';

import { createSupabaseServiceClient } from './supabase';

describe('createSupabaseServiceClient', () => {
  it('builds outside a request event — no throw, no tally to feed', () => {
    // The env stub reads process.env at access time; throwaway values.
    const savedUrl = process.env.SUPABASE_URL;
    const savedKey = process.env.SUPABASE_SECRET_KEY;
    process.env.SUPABASE_URL = 'https://orbit-test.supabase.co';
    process.env.SUPABASE_SECRET_KEY = 'test-service-role-key';
    try {
      const client = createSupabaseServiceClient();
      expect(client).toBeTruthy();
    } finally {
      if (savedUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = savedUrl;
      if (savedKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
      else process.env.SUPABASE_SECRET_KEY = savedKey;
    }
  });
});
