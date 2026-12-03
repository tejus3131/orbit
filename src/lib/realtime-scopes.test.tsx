// The per-viewer realtime binding lists (card #126): the acceptance
// test for "zero unfiltered bindings" — a viewer's bindings must be
// scoped to THEIR workspaces and THEIR user id, so a change in a
// workspace they don't belong to matches no binding and produces no
// snapshot. The producers build their channels from these descriptors,
// and the e2e suite (e2e/r126-scoped-bindings.spec.ts) proves the
// delivery behavior end to end.
import { describe, expect, it } from 'vitest';

import {
  dashboardBindings,
  inFilterChunks,
  IN_FILTER_CHUNK,
  scopeAfterWake,
} from './realtime-scopes';

const VIEWER_A = '5eed0000-0000-4000-8000-000000000004';
const VIEWER_B = '5eed0000-0000-4000-8000-000000000006';
const WS_A = '5eed0000-0000-4000-8001-00000000000a';
const WS_B = '5eed0000-0000-4000-8001-00000000000b';

describe('inFilterChunks', () => {
  it('builds one in-list filter for a viewer with few workspaces', () => {
    expect(inFilterChunks('workspace_id', [WS_A, WS_B])).toEqual([
      `workspace_id=in.(${WS_A},${WS_B})`,
    ]);
  });

  it('dedupes and drops empty ids', () => {
    expect(inFilterChunks('id', [WS_A, WS_A, ''])).toEqual([`id=in.(${WS_A})`]);
  });

  it('chunks past the realtime ceiling instead of degrading to unfiltered', () => {
    const many = Array.from({ length: IN_FILTER_CHUNK + 3 }, (_, i) => `ws-${i}`);
    const chunks = inFilterChunks('workspace_id', many);
    expect(chunks).toHaveLength(2);
    for (const chunk of chunks) expect(chunk).toMatch(/^workspace_id=in\./);
    expect(chunks.join(' ').match(/ws-\d+/g)).toHaveLength(IN_FILTER_CHUNK + 3);
    // No value is dropped or duplicated across the boundary.
    expect(chunks[0].match(/ws-\d+/g)).toHaveLength(IN_FILTER_CHUNK);
    expect(chunks[1].match(/ws-\d+/g)).toHaveLength(3);
  });

  it('binds nothing for an empty scope — in.() is not a filter', () => {
    expect(inFilterChunks('workspace_id', [])).toEqual([]);
  });
});

describe('dashboardBindings', () => {
  it('scopes every binding to the viewer — nothing unfiltered', () => {
    const bindings = dashboardBindings(VIEWER_A, [WS_A]);
    expect(bindings.length).toBeGreaterThan(0);
    for (const binding of bindings) {
      expect(binding.filter).toMatch(/^(workspace_id|owner_id|user_id)=/);
    }
    // The six surfaces the dashboard list depends on are all present.
    expect(new Set(bindings.map((b) => b.table))).toEqual(
      new Set([
        'boards',
        'board_access',
        'teams',
        'board_team_access',
        'workspace_members',
        'team_members',
      ]),
    );
  });

  it('a viewer of workspace A hears nothing about workspace B (the isolation contract)', () => {
    const viewerA = dashboardBindings(VIEWER_A, [WS_A]);
    for (const binding of viewerA) {
      if (binding.filter.startsWith('workspace_id')) {
        expect(binding.filter).toContain(WS_A);
        expect(binding.filter).not.toContain(WS_B);
      }
    }
    // Their own rows ride user_id filters: another person's team
    // join/leave (the old org-wide resync) matches nothing here.
    expect(viewerA.filter((b) => b.table === 'team_members')).toEqual([
      { table: 'team_members', event: '*', filter: `user_id=eq.${VIEWER_A}` },
    ]);
  });

  it('a member of two workspaces hears both — switching stays instant', () => {
    const both = dashboardBindings(VIEWER_A, [WS_A, WS_B]);
    const workspaceFilters = both
      .filter((b) => b.filter.startsWith('workspace_id'))
      .map((b) => b.filter);
    // One chunk, shared by every workspace-shaped table — not one
    // binding per workspace.
    expect(new Set(workspaceFilters)).toEqual(new Set([`workspace_id=in.(${WS_A},${WS_B})`]));
    expect(both.filter((b) => b.table === 'teams')).toHaveLength(1);
  });

  it('a viewer with no workspaces still watches their own rows (the first join rebuilds)', () => {
    const none = dashboardBindings(VIEWER_A, []);
    expect(none.map((b) => b.table).sort()).toEqual([
      'board_access',
      'boards',
      'team_members',
      'workspace_members',
    ]);
    for (const binding of none) {
      expect(binding.filter).toBe(
        binding.table === 'boards' ? `owner_id=eq.${VIEWER_A}` : `user_id=eq.${VIEWER_A}`,
      );
    }
  });

  it('personal grants ride the viewer user_id — a delegated grant outside the workspaces still lands', () => {
    // A delegation grant (0021) or an MCP grant can name a user who is
    // not a member of the board's workspace: user_board_access honours
    // the row regardless, so the grant (and its revoke) must reach this
    // dashboard through a user_id binding, not a workspace one.
    const bindings = dashboardBindings(VIEWER_A, [WS_A]);
    expect(bindings.filter((b) => b.table === 'board_access')).toEqual([
      { table: 'board_access', event: '*', filter: `user_id=eq.${VIEWER_A}` },
    ]);
  });

  it('two viewers of different workspaces never share a filter', () => {
    const a = dashboardBindings(VIEWER_A, [WS_A]).map((b) => b.filter);
    const b = dashboardBindings(VIEWER_B, [WS_B]).map((b) => b.filter);
    expect(a).not.toEqual(b);
    expect(a.some((filter) => b.includes(filter))).toBe(false);
  });
});

describe('scopeAfterWake', () => {
  it('a successful re-read replaces the scope — a new workspace is heard from here on', async () => {
    const next = await scopeAfterWake([WS_A], Promise.resolve([WS_A, WS_B]));
    expect(next).toEqual([WS_A, WS_B]);
  });

  it('a failed re-read keeps the PREVIOUS scope — never an empty rebuild', async () => {
    // The C2 contract: a transient error on the wake re-read must not
    // rebuild the channel with no workspace bindings, which would
    // silently unsubscribe the viewer from every workspace change.
    const kept = await scopeAfterWake([WS_A], Promise.reject(new Error('network glitch')));
    expect(kept).toEqual([WS_A]);
  });

  it('an honest empty is an empty — only failures fall back', async () => {
    // The old `data ?? []` conflated the two: removed from every
    // workspace (a real []) and a failed read both rebuilt with no
    // bindings. The empty is a legitimate answer (the viewer's last
    // membership really is gone) and must be honored.
    const emptied = await scopeAfterWake([WS_A], Promise.resolve([]));
    expect(emptied).toEqual([]);
  });
});
