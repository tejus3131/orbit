// The binding must name the Worker of the same environment: a wrong name would
// let preview call production, and a missing one stops the deploy.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const names = (path: string) =>
  [
    ...readFileSync(new URL(path, import.meta.url), 'utf8').matchAll(
      /"(?:name|service)": "([^"]+)"/g,
    ),
  ].map(([, name]) => name);

it('each environment calls its own links Worker', () => {
  expect(names('../../wrangler.jsonc')).toEqual([
    'orbit',
    'orbit-links',
    'orbit-preview',
    'orbit-links-preview',
  ]);
  expect(names('../../workers/links/wrangler.jsonc')).toEqual([
    'orbit-links',
    'orbit-links-preview',
  ]);
});
