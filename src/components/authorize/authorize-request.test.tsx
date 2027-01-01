import { expect, it } from 'vitest';

import { allEverythingSelection, appNameOf } from './authorize-request';

it('“everything” leaves nothing out: panels and private talk too', () => {
  expect(allEverythingSelection(['ws1']).workspaces.ws1!.conversations).toContain('post');
  expect(allEverythingSelection(['ws1']).account.panels).toEqual(['show', 'clicks']);
});

it('names an app only when its address is exactly the known one', () => {
  expect(appNameOf('claude://claude.ai/callback')).toBe('Claude');
  expect(appNameOf('https://claude.ai/api/mcp/auth_callback')).toBe('Claude');
  expect(appNameOf('cursor://anysphere.cursor-mcp/oauth/callback')).toBe('Cursor');
  for (const other of [
    'https://claude.evil.com/callback',
    'https://claude.ai.evil.com/callback',
    'http://localhost:45123/callback',
    'constructor://x',
    'not an address',
  ]) {
    expect(appNameOf(other)).toBe('your app');
  }
});
