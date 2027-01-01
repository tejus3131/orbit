// The permission taxonomy's dependency machinery — the core of the
// consent/connections UX. These tests pin the reactive behavior:
// writes pull reads on, reads off cascade writes off, tri-state cycles,
// caps strip what a role can't grant, and the stored op map round-trips.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  ACCOUNT_ENTITIES,
  BASELINE_OPS,
  BY_DEFAULT,
  WORKSPACE_ENTITIES,
  capSelection,
  defaultWorkspaceSelection,
  emptySelection,
  normalizeSelection,
  opsToWorkspaceSelection,
  selectionToWorkspaceOps,
  accountState,
  toggleAccountInSelection,
  toggleActionInSelection,
  toggleEntityInSelection,
  capWorkspaceOps,
  toggleWorkspaceInSelection,
  workspaceOps,
  workspaceOpsToSelection,
  type PermissionSelection,
} from './mcp-permissions';

const WS = '11111111-1111-1111-1111-111111111111';
const WS2 = '22222222-2222-2222-2222-222222222222';

const memberCap = { role: 'member' as const, canCreateBoards: false };
const adminCap = { role: 'admin' as const, canCreateBoards: true };
const ownerCap = { role: 'owner' as const, canCreateBoards: true };

const sel = (
  workspaces: Record<string, Record<string, string[]>> = {},
  account: Record<string, string[]> = {},
): PermissionSelection => ({
  workspaces,
  account,
});

describe('dependency resolution — writes imply reads', () => {
  it('enabling a write switches its read on', () => {
    const next = toggleActionInSelection(
      sel({ [WS]: {} }),
      'workspaces',
      WS,
      'cards',
      'create',
      true,
    );
    expect(next.workspaces[WS].cards).toContain('read');
  });

  it('disabling the read switches every dependent write off', () => {
    let s = sel({ [WS]: {} });
    s = toggleActionInSelection(s, 'workspaces', WS, 'cards', 'create', true);
    s = toggleActionInSelection(s, 'workspaces', WS, 'cards', 'update', true);
    expect([...s.workspaces[WS].cards].sort()).toEqual(['create', 'read', 'update']);
    const off = toggleActionInSelection(s, 'workspaces', WS, 'cards', 'read', false);
    expect(off.workspaces[WS].cards).toBeUndefined();
  });

  it('cross-entity requirements pull in (cards.create requires boards.read)', () => {
    const next = toggleActionInSelection(
      sel({ [WS]: {} }),
      'workspaces',
      WS,
      'cards',
      'create',
      true,
    );
    expect(next.workspaces[WS].boards).toContain('read');
  });

  it('disabling boards.read cascades into cards writes', () => {
    let s = sel({ [WS]: {} });
    s = toggleActionInSelection(s, 'workspaces', WS, 'cards', 'create', true);
    const off = toggleActionInSelection(s, 'workspaces', WS, 'boards', 'read', false);
    expect(off.workspaces[WS].cards).toBeUndefined();
    expect(off.workspaces[WS].boards).toBeUndefined();
  });

  it('normalizeSelection enforces requirements server-side too', () => {
    // a crafted payload: cards.create without boards.read
    const crafted = sel({ [WS]: { cards: ['create'] } });
    const normalized = normalizeSelection(crafted);
    expect(normalized.workspaces[WS].boards).toContain('read');
  });
});

describe('tri-state entity toggle', () => {
  it('off → defaults (reads), defaults → everything, everything → off', () => {
    let s = sel({ [WS]: {} }, {});
    // off → reads
    s = toggleEntityInSelection(s, 'workspaces', WS, 'cards', memberCap);
    expect(s.workspaces[WS].cards).toEqual(['read']);
    // reads → everything offered
    s = toggleEntityInSelection(s, 'workspaces', WS, 'cards', memberCap);
    expect(s.workspaces[WS].cards).toEqual(['read', 'create', 'update', 'delete']);
    // everything → off
    s = toggleEntityInSelection(s, 'workspaces', WS, 'cards', memberCap);
    expect(s.workspaces[WS].cards).toBeUndefined();
  });

  it('a member is never offered admin actions', () => {
    let s = sel({ [WS]: {} });
    // First toggle: the reads-only state.
    s = toggleEntityInSelection(s, 'workspaces', WS, 'tags', memberCap);
    expect(s.workspaces[WS].tags).toEqual(['read']);
    // Second toggle: everything offered to a member — read + create on
    // tags (the app opens creation to all members); rename/delete/merge
    // stay admin.
    s = toggleEntityInSelection(s, 'workspaces', WS, 'tags', memberCap);
    expect(s.workspaces[WS].tags?.sort()).toEqual(['create', 'read']);
    s = toggleEntityInSelection(s, 'workspaces', WS, 'tags', adminCap);
    // admin gets everything
    expect(s.workspaces[WS].tags?.sort()).toEqual(['create', 'delete', 'read', 'rename']);
  });

  it('board creation is only offered to those the workspace allows', () => {
    let s = sel({ [WS]: {} });
    // member without board-create rights: entity toggle never grants create
    s = toggleEntityInSelection(s, 'workspaces', WS, 'boards', memberCap);
    expect(s.workspaces[WS].boards).not.toContain('create');
    s = toggleEntityInSelection(s, 'workspaces', WS, 'boards', {
      ...memberCap,
      canCreateBoards: true,
    });
    expect(s.workspaces[WS].boards).toContain('create');
  });
});

describe('entity off cascades dependents (review fix 1)', () => {
  it('cycling the Boards entity to off empties fully-granted Cards', () => {
    let s = sel({ [WS]: {} });
    s = toggleEntityInSelection(s, 'workspaces', WS, 'cards', memberCap); // reads
    s = toggleEntityInSelection(s, 'workspaces', WS, 'cards', memberCap); // everything
    expect(s.workspaces[WS].cards).toContain('update');
    // Boards cycle: [read] → everything → off.
    s = toggleEntityInSelection(s, 'workspaces', WS, 'boards', memberCap);
    expect(s.workspaces[WS].boards).toContain('edit'); // everything
    s = toggleEntityInSelection(s, 'workspaces', WS, 'boards', memberCap); // off
    expect(s.workspaces[WS].boards).toBeUndefined();
    expect(s.workspaces[WS].cards).toBeUndefined(); // cascaded, not re-added
  });

  it('Boards off then reads leaves Cards empty (no silent re-grant)', () => {
    let s = sel({ [WS]: {} });
    s = toggleEntityInSelection(s, 'workspaces', WS, 'cards', memberCap);
    s = toggleEntityInSelection(s, 'workspaces', WS, 'cards', memberCap);
    s = toggleEntityInSelection(s, 'workspaces', WS, 'boards', memberCap); // everything
    s = toggleEntityInSelection(s, 'workspaces', WS, 'boards', memberCap); // off
    s = toggleEntityInSelection(s, 'workspaces', WS, 'boards', memberCap); // reads
    expect(s.workspaces[WS].cards).toBeUndefined();
  });
});

describe('tri-state workspace toggle', () => {
  it('off → every entity\u2019s reads, then everything, then off', () => {
    let s = emptySelection();
    s = toggleWorkspaceInSelection(s, WS, memberCap);
    expect(s.workspaces[WS].cards).toEqual(['read']);
    expect(s.workspaces[WS].chat).toEqual(['read']);
    expect(s.workspaces[WS].tags).toEqual(['read']);
    s = toggleWorkspaceInSelection(s, WS, memberCap);
    expect(s.workspaces[WS].boards).toContain('edit');
    expect(s.workspaces[WS].cards).toContain('delete');
    s = toggleWorkspaceInSelection(s, WS, memberCap);
    expect(s.workspaces[WS]).toBeUndefined(); // org off = key gone
  });
});

describe('caps — a grant can never exceed the user\u2019s own reach', () => {
  it('strips admin/owner actions from a member', () => {
    const crafted = normalizeSelection(
      sel({
        [WS]: {
          cards: ['read', 'create', 'update', 'delete'],
          tags: ['read', 'create', 'rename', 'delete'],
          teams: ['read', 'manage'],
          boards: ['read', 'create', 'delete'],
        },
      }),
    );
    const capped = capSelection(crafted, { [WS]: memberCap });
    expect(capped.workspaces[WS].cards).toContain('delete'); // member can delete cards
    expect(capped.workspaces[WS].tags?.sort()).toEqual(['create', 'read']); // create is member-level; rename/delete stay admin
    expect(capped.workspaces[WS].teams).toEqual(['read']); // team manage is admin
    expect(capped.workspaces[WS].boards).not.toContain('delete');
    expect(capped.workspaces[WS].boards).not.toContain('create'); // gate blocks it
  });

  it('keeps everything for an owner', () => {
    const crafted = normalizeSelection(
      sel({ [WS]: { boards: ['read', 'create', 'edit', 'delete'] } }),
    );
    const capped = capSelection(crafted, { [WS]: ownerCap });
    expect(capped.workspaces[WS].boards?.sort()).toEqual(['create', 'delete', 'edit', 'read']);
  });

  it('drops workspaces the user is not in', () => {
    const crafted = normalizeSelection(sel({ [WS2]: { cards: ['read'] } }));
    const capped = capSelection(crafted, { [WS]: memberCap });
    expect(capped.workspaces[WS2]).toBeUndefined();
  });
});

describe('round-trip — stored ops ↔ picker selection', () => {
  it('selection → ops → selection keeps every action intact', () => {
    let s = sel({ [WS]: {} }, {});
    s = toggleActionInSelection(s, 'workspaces', WS, 'cards', 'update', true);
    s = toggleActionInSelection(s, 'workspaces', WS, 'chat', 'post', true);
    s = toggleActionInSelection(s, 'account', null, 'notifications', 'mark', true);
    const ops = selectionToWorkspaceOps(s)!;
    expect(ops[WS]).toContain('update_card');
    expect(ops[WS]).toContain('move_card');
    expect(ops[WS]).toContain('get_cards'); // pulled in
    expect(ops['*']).toContain('mark_notification_read');
    const back = workspaceOpsToSelection(ops);
    expect(back.workspaces[WS].cards).toContain('update');
    expect(back.account.notifications).toContain('mark');
  });
});

describe('taxonomy sanity', () => {
  it('every workspace entity but settings (owners only) has a member-visible action', () => {
    for (const entity of WORKSPACE_ENTITIES.filter((e) => e.id !== 'settings')) {
      expect(entity.actions.some((a) => !a.role || a.role === 'member')).toBe(true);
    }
  });

  it('a connection made before #353 keeps its ticks and gains none', () => {
    const stored = [
      'list_teams',
      'create_team',
      'update_team',
      'add_team_member',
      'remove_team_member',
    ];
    stored.push('list_boards', 'get_board', 'get_board_full', 'rename_board', 'update_board');
    const selection = opsToWorkspaceSelection(stored);
    expect(selection.teams).toEqual(['read', 'manage']);
    expect(selection.boards).toEqual(['read', 'edit']);
  });

  it('panel clicks bring the panel along, and go with it', () => {
    const entity = toggleEntityInSelection(emptySelection(), 'account', null, 'panels', null);
    expect(entity.account.panels).toEqual(['show', 'clicks']);
    const own = toggleActionInSelection(
      emptySelection(),
      'account',
      null,
      'panels',
      'clicks',
      true,
    );
    expect([...own.account.panels].sort()).toEqual(['clicks', 'show']);
    const off = toggleActionInSelection(own, 'account', null, 'panels', 'show', false);
    expect(off.account.panels ?? []).toEqual([]);
  });

  it('the account checkbox goes from nothing to reads to everything and back', () => {
    const reads = toggleAccountInSelection(emptySelection());
    expect(accountState(emptySelection())).toBe(null);
    expect(accountState(reads)).toBe(false);
    expect(reads.account.notifications).toEqual(['read']);
    expect(reads.account.panels).toBeUndefined();
    const all = toggleAccountInSelection(reads);
    expect(accountState(all)).toBe(true);
    expect(all.account.panels).toEqual(['show', 'clicks']);
    expect(toggleAccountInSelection(all).account).toEqual({});
  });

  it('account entities have no roles or gates', () => {
    for (const entity of ACCOUNT_ENTITIES) {
      for (const action of entity.actions) {
        expect(action.role).toBeUndefined();
        expect(action.gate).toBeUndefined();
      }
    }
  });
});

// ── the grant/request split ────────────────────────────────────────────────
// 'Grant & request access' used to be one member-offered action — members
// saw grant_board_access (an admin-tier power) next to their own. Now
// request is member-level, grant is admin-tier, and the cap enforces it.

describe('access entity: grant vs request', () => {
  it('members keep request but lose grant', () => {
    const capped = capSelection(sel({ [WS]: { access: ['check', 'request', 'grant'] } }), {
      [WS]: memberCap,
    });
    expect(capped.workspaces[WS].access).toEqual(['check', 'request']);
  });

  it('admins keep both', () => {
    const capped = capSelection(sel({ [WS]: { access: ['check', 'request', 'grant'] } }), {
      [WS]: adminCap,
    });
    expect(capped.workspaces[WS].access).toEqual(['check', 'request', 'grant']);
  });

  it('the ops round-trip: request maps to request_board_access only', () => {
    const ops = workspaceOps({ access: ['check', 'request'] });
    expect(ops).toContain('request_board_access');
    expect(ops).not.toContain('grant_board_access');
    const back = workspaceOpsToSelection({ [WS]: ops }).workspaces[WS];
    expect(back.access).toEqual(['check', 'request']);
  });

  it('grant_board_access is still grantable for admins (ALL_OPS intact)', () => {
    expect(WORKSPACE_ENTITIES.flatMap((e) => e.actions).flatMap((a) => a.ops)).toContain(
      'grant_board_access',
    );
  });
});

// ── null stored ops (review round 2) ───────────────────────────────────────
// updateConnectionPermissions returns null when a cap strips BY_DEFAULT;
// workspaceOpsToSelection must tolerate it — the empty selection, never a
// crash (same path legacy tokens with null workspace_ops take).

describe('workspaceOpsToSelection null tolerance', () => {
  it('returns the empty selection for null stored ops', () => {
    expect(workspaceOpsToSelection(null)).toEqual({ workspaces: {}, account: {} });
    expect(workspaceOpsToSelection(undefined)).toEqual({ workspaces: {}, account: {} });
  });

  it('a cap that strips a workspace grant round-trips to no workspace access', () => {
    // A demoted member's leftover admin grant, capped away server-side:
    // the workspace key disappears; only the account baseline (the
    // identity pair every connection carries) remains.
    const stored = selectionToWorkspaceOps(
      capSelection(sel({ [WS]: { boards: ['delete'] } }), { [WS]: memberCap }),
    );
    expect(stored).not.toBeNull();
    // Only the baseline identity pair remains (it rides along per bucket
    // by design); every workspace grant is gone.
    expect(stored![WS]).toEqual(['get_me', 'list_workspaces']);
    const round = workspaceOpsToSelection(stored);
    // No workspace entity actions survive the strip; the account bucket
    // is exactly the baseline reads (profile + workspace list).
    expect(
      Object.values(round.workspaces).every((entities) => Object.keys(entities).length === 0),
    ).toBe(true);
    expect(round.account).toEqual({ profile: ['read'], workspaces: ['read'] });
  });
});
// ── op-level recap (role changes vs saved tokens) ──────────────────────────
// A demoted admin's stored grant must shrink to what their CURRENT role
// can still back — the connection stops carrying dead powers.

describe('capWorkspaceOps', () => {
  const full = [
    'get_me',
    'list_workspaces', // baseline — always survive
    'list_boards',
    'get_board',
    'get_cards', // member reads
    'create_card',
    'update_card',
    'move_card',
    'resolve_card',
    'unresolve_card',
    'rename_list',
    'update_list',
    'delete_list', // member writes (lists_delete_edit — RLS, not role)
    'delete_board', // admin writes
    'create_tag',
    'rename_tag',
    'merge_tags', // tag powers (create is member-level; tags never delete)
    'invite_member',
    'resolve_access_request', // admin people powers
    'create_board', // the gated op
    'search',
  ];

  it('a member keeps member ops; admin powers fall away', () => {
    const capped = capWorkspaceOps(full, memberCap);
    for (const op of ['list_boards', 'create_card', 'update_card', 'search', 'get_me']) {
      expect(capped).toContain(op);
    }
    for (const op of [
      'delete_board',
      'rename_tag',
      'merge_tags',
      'invite_member',
      'resolve_access_request',
      'create_board',
    ]) {
      expect(capped).not.toContain(op);
    }
    // List DELETION is member-level in the app (lists_delete_edit) —
    // the taxonomy matches it.
    expect(capped).toContain('delete_list');
    // Tag CREATION is member-level in the app (tags_insert_member) —
    // the taxonomy matches it.
    expect(capped).toContain('create_tag');
  });

  it('an admin keeps everything except owner-tier (there is none) — and the gate', () => {
    const capped = capWorkspaceOps(full, adminCap);
    expect(capped).toContain('delete_board');
    expect(capped).toContain('invite_member');
    // board creation is gated by board_creation policy, not role:
    // adminCap has canCreateBoards: true here.
    expect(capped).toContain('create_board');
  });

  it('the board-creation gate strips create_board when the policy closes', () => {
    const closedMember = { role: 'member' as const, canCreateBoards: false };
    expect(capWorkspaceOps(['create_board', 'get_me'], closedMember)).toEqual(['get_me']);
    const openMember = { role: 'member' as const, canCreateBoards: true };
    expect(capWorkspaceOps(['create_board', 'get_me'], openMember)).toEqual([
      'create_board',
      'get_me',
    ]);
  });

  it('baseline identity ops always survive, unknown ops fall away', () => {
    const capped = capWorkspaceOps(['get_me', 'list_workspaces', 'made_up_op'], memberCap);
    expect(capped).toEqual(['get_me', 'list_workspaces']);
  });
});

// ── SQL parity: the full workspace grant (0100, ADR-21) ────────────────────
// When a scoped connection creates a workspace, the database grants the
// new bucket with public.orb_workspace_ops_all() (PostgreSQL cannot read
// this taxonomy). That list must be EXACTLY what the consent page would
// store for an owner with everything ticked — every workspace entity op
// plus the baseline pair — so a taxonomy change that forgets the SQL
// side fails here instead of shipping an auto-grant that lags behind.
// Private talk is not in "everything", so not in this grant either (ADR-0056).
describe('SQL parity — orb_workspace_ops_all() ↔ the taxonomy', () => {
  const expected = [
    ...new Set([
      ...BY_DEFAULT.flatMap((entity) => entity.actions.flatMap((action) => action.ops)),
      ...BASELINE_OPS,
    ]),
  ].sort();

  /** The LATEST definition of orb_workspace_ops_all across the
   * append-only migrations, as a sorted op list. */
  const sqlOps = (() => {
    const dir = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url));
    const blocks = readdirSync(dir)
      .filter((name) => name.endsWith('.sql'))
      .sort()
      .flatMap((name) => {
        const sql = readFileSync(`${dir}${name}`, 'utf8');
        const matches = [
          ...sql.matchAll(
            /create\s+or\s+replace\s+function\s+public\.orb_workspace_ops_all\(\)[\s\S]*?array\[([\s\S]*?)\]/gi,
          ),
        ];
        return matches.map((match) => match[1]!);
      });
    if (blocks.length === 0) return null;
    return [
      ...new Set(
        blocks[blocks.length - 1]!.split(',').map((part) => part.trim().replace(/^'|'$/g, '')),
      ),
    ].sort();
  })();

  it('a workspace an agent makes comes with all but private talk', () => {
    expect(
      sqlOps,
      'public.orb_workspace_ops_all() is defined in supabase/migrations',
    ).not.toBeNull();
    expect(sqlOps).toEqual(expected);
  });
});

describe('private talk', () => {
  const OPS = WORKSPACE_ENTITIES.find((entity) => entity.id === 'conversations')!.actions.flatMap(
    (action) => action.ops,
  );
  const has = (s: PermissionSelection) =>
    workspaceOps(s.workspaces[WS] ?? {}).some((op) => OPS.includes(op));
  const cap = { role: 'owner' as const, canCreateBoards: true };

  it('is in no default, and in every "everything"', () => {
    expect(has({ workspaces: { [WS]: defaultWorkspaceSelection() }, account: {} })).toBe(false);
    const reads = toggleWorkspaceInSelection(emptySelection(), WS, cap);
    const all = toggleWorkspaceInSelection(reads, WS, cap);
    expect([has(reads), has(all)]).toEqual([false, true]);
    expect(all.workspaces[WS]!.conversations).toHaveLength(5);
    // All of it is on: the next press turns it off.
    expect(toggleWorkspaceInSelection(all, WS, cap).workspaces[WS]).toBeUndefined();
  });

  it('is ticked by its own name', () => {
    const reads = toggleWorkspaceInSelection(emptySelection(), WS, cap);
    const talks = toggleEntityInSelection(reads, 'workspaces', WS, 'conversations', cap);
    expect(talks.workspaces[WS]!.conversations).toEqual(['read']);
  });
});
