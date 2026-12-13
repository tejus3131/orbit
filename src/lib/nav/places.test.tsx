import { flush } from 'solid-js';
import { expect, test, vi } from 'vitest';

import { places, visit } from './places';

vi.mock('../cache', () => ({ cacheGet: async () => undefined, cachePut: () => {} }));

const place = (href: string) => ({ href, title: href, context: '', boardId: href });

test('leaving keeps the order of calls and never adds a place', async () => {
  void visit(place('/a'));
  // Card A closes as card B opens: both calls are in flight together.
  void visit(place('/a'), true);
  void visit(place('/b'));
  await visit(place('/never-opened'), true);
  flush();
  expect(places().map((entry) => entry.href)).toEqual(['/b', '/a']);
});
