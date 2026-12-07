// Unit tests for scripts/check-server-imports.mjs (card #136): the
// declaration resolver's shapes (the mixed-module wrapper, the
// re-export chain, the return-type annotation that must not swallow
// the body) and the ratchet's three failure modes. The temp fixtures
// live in a throwaway directory so the real tree never matters.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { evaluate, isServerFunction, scanComponents } from './check-server-imports.mjs';

const dirs = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

function fixture(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'server-imports-'));
  dirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

describe('isServerFunction — the declaration resolver', () => {
  it('a function whose body carries the directive is a server function', () => {
    const root = fixture({
      'src/lib/mod.ts': `export async function createWorkspace(name: string): Promise<{ id: string }> {
  'use server';
  return { id: 'w1' };
}`,
    });
    expect(isServerFunction(path.join(root, 'src/lib/mod.ts'), 'createWorkspace')).toBe(true);
  });

  it('a client wrapper that CALLS a server function is not one', () => {
    // the mixed-module shape (lib/auth.ts's getMe): the directive lives
    // in a DIFFERENT declaration the wrapper calls — the import of the
    // wrapper is legal.
    const root = fixture({
      'src/lib/mod.ts': `const readMe = GET(async () => {
  'use server';
  return null;
});
export const getMe = offlineQuery('me', () => 'me', readMe, null);
export function refresh(): void {
  void getMe();
}`,
    });
    const file = path.join(root, 'src/lib/mod.ts');
    expect(isServerFunction(file, 'getMe')).toBe(false);
    expect(isServerFunction(file, 'refresh')).toBe(false);
  });

  it('a `GET(async () => { use server })` const is a server function', () => {
    const root = fixture({
      'src/lib/mod.ts': `export const myStatus = GET(async (): Promise<MyStatus | null> => {
  'use server';
  return null;
});`,
    });
    expect(isServerFunction(path.join(root, 'src/lib/mod.ts'), 'myStatus')).toBe(true);
  });

  it('a re-export through a barrel resolves to the owning declaration', () => {
    const root = fixture({
      'src/lib/mod.ts': `export async function inviteMember(input: { email: string }) {
  'use server';
  return input.email;
}`,
      'src/lib/index.ts': `export { inviteMember } from './mod';`,
    });
    expect(isServerFunction(path.join(root, 'src/lib/index.ts'), 'inviteMember')).toBe(true);
  });

  it('an object-typed parameter and a generic return type do not hide the body', () => {
    const root = fixture({
      'src/lib/mod.ts': `export async function acceptInvite(token: string): Promise<{
  workspaceId: string;
}> {
  'use server';
  return { workspaceId: 'w1' };
}`,
    });
    expect(isServerFunction(path.join(root, 'src/lib/mod.ts'), 'acceptInvite')).toBe(true);
  });

  it('a directive in a comment is not a server function', () => {
    const root = fixture({
      'src/lib/mod.ts': `export function plain(): void {
  // someone wrote 'use server' in a comment here
  return;
}`,
    });
    expect(isServerFunction(path.join(root, 'src/lib/mod.ts'), 'plain')).toBe(false);
  });
});

describe('scanComponents — runtime bindings only', () => {
  it('flags a value import, skips import type and type specifiers, skips tests', () => {
    const root = fixture({
      'src/lib/mod.ts': `export async function saveTheme(theme: string): Promise<boolean> {
  'use server';
  return true;
}
export const THEMES = ['system', 'dark'] as const;
export type Theme = (typeof THEMES)[number];
export function applyTheme(theme: Theme): void {}`,
      'src/components/A.tsx': `import { saveTheme, applyTheme, type Theme } from '../lib/mod';
import type { saveTheme as t } from '../lib/mod';
import { THEMES } from '../lib/mod';
export const A = () => <button onClick={() => saveTheme('dark')} />;`,
      'src/components/A.test.tsx': `import { saveTheme } from '../lib/mod';
vi.mock('../lib/mod', () => ({}));`,
    });
    const found = scanComponents(path.join(root, 'src/components'));
    // Outside the repo the keys are `../`-relative; match on the tail.
    const keys = [...found.keys()].filter((k) => k.endsWith('src/components/A.tsx'));
    expect(keys).toHaveLength(1);
    // applyTheme and THEMES are client exports of a mixed module — only
    // the server function is named.
    expect([...found.get(keys[0])]).toEqual(['saveTheme']);
  });
});

describe('evaluate — the ratchet', () => {
  const found = new Map([['src/components/A.tsx', new Set(['saveTheme'])]]);

  it('passes with the file listed at its current symbols', () => {
    expect(evaluate(found, { 'src/components/A.tsx': ['saveTheme'] })).toEqual([]);
  });

  it('fails an unlisted file, naming the symbol', () => {
    const errors = evaluate(found, {});
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('src/components/A.tsx');
    expect(errors[0]).toContain("'saveTheme'");
  });

  it('fails a listed file that gains a NEW server symbol', () => {
    const grown = new Map([['src/components/A.tsx', new Set(['saveTheme', 'deleteAccount'])]]);
    const errors = evaluate(grown, { 'src/components/A.tsx': ['saveTheme'] });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("'deleteAccount'");
    expect(errors[0]).toContain('only shrinks');
  });

  it('fails a listed file fixed elsewhere — the list must shrink', () => {
    const errors = evaluate(new Map(), { 'src/components/A.tsx': ['saveTheme'] });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Shrink the list');
  });

  it('accepts an allow-list subset (the file shed one of two symbols)', () => {
    const one = new Map([['src/components/A.tsx', new Set(['saveTheme'])]]);
    expect(evaluate(one, { 'src/components/A.tsx': ['saveTheme', 'deleteAccount'] })).toEqual([]);
  });
});
