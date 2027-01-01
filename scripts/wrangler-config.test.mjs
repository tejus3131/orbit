// @vitest-environment node
// Left out of the config, wrangler turns workers.dev back on at every
// deploy, and that address skips Cloudflare Access on preview. Read through
// wrangler so that inheritance and defaults count as they do in a deploy.
import { describe, expect, it } from 'vitest';
import { unstable_readConfig as readConfig } from 'wrangler';

describe('the workers answer on their custom domains only', () => {
  it.each([
    ['production', undefined, 'orbit'],
    ['preview', 'preview', 'orbit-preview'],
  ])('%s', (_label, env, name) => {
    const config = readConfig({ config: 'wrangler.jsonc', env });
    expect(config.name).toBe(name);
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
  });
});
