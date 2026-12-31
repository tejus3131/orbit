// Stacks of every browser become frames PostHog accepts, without the message.
import { afterEach, expect, it } from 'vitest';

import { sanitizeStack, stackFrames } from './sanitize';

const FILE = 'https://orbit.test/assets/index-abc.js';
afterEach(() => {
  delete (globalThis as { _posthogChunkIds?: unknown })._posthogChunkIds;
});

it('reads Safari and Firefox stacks, oldest call first', () => {
  const frames = stackFrames(sanitizeStack(`save@${FILE}:1:20\n@${FILE}:3:4`));
  expect(frames).toMatchObject([
    { platform: 'web:javascript', function: '?', lineno: 3 },
    { platform: 'web:javascript', function: 'save', lineno: 1, colno: 20 },
  ]);
});

it('keeps nothing a person wrote', () => {
  const stack = `Error: Fix login for ann@example.com\nat ann@example.com:1:2\nsave@${FILE}:1:20`;
  const text = JSON.stringify(stackFrames(sanitizeStack(stack)));
  expect(text).toContain('save');
  expect(text).not.toMatch(/Fix login|example\.com/);
});

it('names the source map a file was uploaded with', () => {
  Object.assign(globalThis, { _posthogChunkIds: { [`Error\n    at ${FILE}:1:9`]: 'map-1' } });
  expect(stackFrames(sanitizeStack(`Error\n    at save (${FILE}:1:20)`))).toMatchObject([
    { chunk_id: 'map-1' },
  ]);
});

it('says when the code ran on the server', () => {
  const frames = stackFrames(sanitizeStack('Error\n    at run (/app/x.js:1:2)'), 'node:javascript');
  expect(frames?.[0]?.platform).toBe('node:javascript');
});
