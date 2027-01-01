// The docs page, the skill and the server name the same tools. Each used to be
// kept by hand, and an agent believes whichever it read.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const TOOLS_DIR = 'supabase/functions/mcp/tools';
const namesIn = (text) =>
  [...text.matchAll(/^\s*(?:(?:\{ )?name: |tool\(\s*)'([a-z_]+)'/gm)].map((m) => m[1]);
const served = readdirSync(TOOLS_DIR).flatMap((file) =>
  namesIn(readFileSync(`${TOOLS_DIR}/${file}`, 'utf8')),
);
const reference = readFileSync('src/components/docs/mcp-tools.ts', 'utf8');
const documented = namesIn(reference.slice(reference.indexOf('export const TOOLS')));

describe('the MCP tools', () => {
  it('are all on the docs page, and no others', () => {
    expect(served.length).toBeGreaterThan(70);
    expect([...documented].sort()).toEqual([...served].sort());
  });

  it('are the only ones the skill tells agents to call', () => {
    const skill = readFileSync('.agents/skills/orbit/SKILL.md', 'utf8');
    const verbs = new Set(served.map((name) => name.split('_')[0]));
    const fields = ['claim_token', 'client_op', 'list_id', 'open_url'];
    const former = ['delete_board', 'delete_team', 'change_board_access', 'resolve_access_request'];
    const called = [...skill.matchAll(/`([a-z]+(?:_[a-z]+)+)(?:\([^`]*\))?`/g)].map((m) => m[1]);
    const unknown = called.filter(
      (name) =>
        verbs.has(name.split('_')[0]) &&
        !served.includes(name) &&
        ![...former, ...fields].includes(name),
    );
    expect(unknown).toEqual([]);
  });
});
