// The pure parts of `pnpm local`: what the database needs for a branch,
// and the settings the app is started with.
import { describe, expect, it } from 'vitest';

import { appEnv, parseStatus, planDatabase } from './local.mjs';

const files = ['0001_init', '0002_next'];

describe('planDatabase', () => {
  it('leaves a database that matches the branch', () => {
    expect(planDatabase(files, files)).toBe('current');
  });

  it('applies new migrations on top, keeping data', () => {
    expect(planDatabase(['0001_init'], files)).toBe('migrate');
  });

  it('rebuilds when the database came from another branch', () => {
    expect(planDatabase([...files, '0003_elsewhere'], files)).toBe('reset');
    expect(planDatabase(['0001_init', '0002_other'], files)).toBe('reset');
  });
});

describe('appEnv', () => {
  const env = appEnv(
    parseStatus('API_URL="http://127.0.0.1:54321"\nPUBLISHABLE_KEY="pk"\nSECRET_KEY="sk"\n'),
  );

  it('points server and browser at the local stack', () => {
    expect(env.SUPABASE_URL).toBe('http://127.0.0.1:54321');
    expect(env.VITE_SUPABASE_URL).toBe(env.SUPABASE_URL);
    expect(env.SUPABASE_SECRET_KEY).toBe('sk');
  });

  it('turns outgoing mail and push off', () => {
    expect(env.RESEND_API_KEY).toBe('');
    expect(env.VAPID_PRIVATE_KEY).toBe('');
  });

  it('keeps telemetry and advertised endpoints on this machine', () => {
    expect(env.POSTHOG_HOST).toBe('http://127.0.0.1:9');
    expect(env.VITE_APP_URL).toBe('http://localhost:3000');
  });
});
