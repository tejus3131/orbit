// Version parity (card #218): the version lives in package.json and is
// copied to the places that cannot import it — vite.config.ts's `define`
// bakes it into the app, and supabase/functions/mcp/version.ts carries it
// into the separately deployed Deno bundle (the same rule as brand.json).
// This test pins all three to the same value: a bump that touches one
// surface and not the others fails here instead of shipping a split
// version. `pnpm release --apply` is the tool that writes them together.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { APP_VERSION, COMMIT_SHA } from './version';

// This test runs in the client (jsdom) project where `import.meta.url` is
// not a file: URL, so the files are reached from the process cwd — vitest
// always runs with the project root as cwd.
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const mcpSource = readFileSync('supabase/functions/mcp/version.ts', 'utf8');

describe('version parity — package.json ↔ build define ↔ MCP bundle', () => {
  it("bakes package.json's version into the app", () => {
    expect(APP_VERSION).toBe(pkg.version);
  });

  it('carries the same version into the MCP function', () => {
    expect(mcpSource).toContain(`export const APP_VERSION = '${pkg.version}';`);
  });

  it("shortens the baked commit sha to its 7-char form (or 'dev' off CI)", () => {
    expect(COMMIT_SHA === 'dev' || /^[0-9a-f]{7}$/.test(COMMIT_SHA)).toBe(true);
  });
});
