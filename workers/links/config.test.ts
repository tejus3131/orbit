// The settings that keep this Worker apart. A change here needs a reason in
// ADR-0052.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
// Comments there fill whole lines.
const config = JSON.parse(
  text('./wrangler.jsonc')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,(?=\s*[}\]])/g, ''),
) as Record<string, unknown> & { env: Record<string, Record<string, unknown>> };
const workflow = (name: string) => text(`../../.github/workflows/deploy-${name}.yml`);

describe('the links Worker', () => {
  it('has no public address', () => {
    expect(config).toMatchObject({ workers_dev: false, preview_urls: false });
    for (const part of [config, ...Object.values(config.env)])
      expect(Object.keys(part)).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/route/)]),
      );
    // Its one handler takes no request. Without it Cloudflare refuses the deploy.
    expect(text('./index.ts').match(/\bfetch\b.*\n.*/g)).toEqual([
      'fetch(): Response {\n    return new Response(null, { status: 404 });',
    ]);
  });

  it('holds nothing worth taking', () => {
    expect(Object.keys(config).sort()).toEqual([
      '$schema',
      'compatibility_date',
      'compatibility_flags',
      'env',
      'main',
      'name',
      'observability',
      'preview_urls',
      'vars',
      'workers_dev',
    ]);
    expect(config.compatibility_flags).toEqual(['global_fetch_strictly_public']);
    expect(Object.keys(config.env)).toEqual(['preview']);
    expect(Object.keys(config.env.preview!).sort()).toEqual(['name', 'vars']);
    for (const vars of [config.vars, config.env.preview!.vars])
      expect(vars).toEqual({ OWN_ZONE: 'tejusgupta.dev' });
  });

  it('is deployed first, each environment to its own', () => {
    const command = 'wrangler deploy --config workers/links/wrangler.jsonc';
    expect(workflow('preview')).toContain(`${command} --env preview\n`);
    expect(workflow('prod')).toContain(`${command} --env=""\n`);
    for (const name of ['preview', 'prod']) {
      const steps = workflow(name);
      expect(steps.indexOf(command)).toBeGreaterThan(0);
      expect(steps.indexOf(command)).toBeLessThan(steps.indexOf('supabase db push --remote'));
    }
  });
});
