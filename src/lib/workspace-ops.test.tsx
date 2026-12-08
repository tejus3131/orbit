// The workspace op registry's tag-changed op (#243): the rename's
// targeted relay payload. The canonical test's zero-refetch bar rides on
// it — receivers write the entity store and hold the detail draft's row
// as a provisional, and nothing re-reads the workspace for a one-row
// change. These pin the registry's three halves: guards (the merge's
// keep), the draft patch, and the durable echo that retires the op.
import { describe, expect, it } from 'vitest';

import { tagGuard } from './sync';
import {
  applyDetailOp,
  describeWorkspaceOp,
  echoDetailOp,
  grantGrowsBoardContext,
  guardsForDetailOp,
  mergeWorkspaceDetail,
  openBoardAccessLost,
  revokeRemovesMyAccess,
  tempIdsForDetailOp,
  wsDescribeContext,
  WS_OPS_KNOWN,
  type WorkspaceOpPayload,
} from './workspace-ops';
import type { WorkspaceDetail } from './workspaces';

const detail = (
  tags: Array<{ id: string; name: string; description: string }>,
): WorkspaceDetail => ({
  workspace: { id: 'ws1', name: 'Alpha', invite_domains: [], board_creation: 'everyone' },
  myRole: 'member',
  members: [],
  invites: [],
  boards: [],
  retiredBoards: [],
  access: {},
  tags,
  teams: [],
  deactivatedTeams: [],
  teamAccess: {},
});

const rename: WorkspaceOpPayload = {
  kind: 'tag-changed',
  tagId: 't1',
  workspaceId: 'ws1',
  name: 'beta',
  description: 'renamed',
};

describe('tag-changed op (#243)', () => {
  it('is a known op kind, guarded by its entity key, with no temp ids', () => {
    expect(WS_OPS_KNOWN.has('tag-changed')).toBe(true);
    expect(guardsForDetailOp(rename, null)).toEqual([tagGuard('t1')]);
    expect(tempIdsForDetailOp(rename)).toEqual([]);
  });

  it('patches the draft row and re-sorts the vocabulary', () => {
    const draft = detail([
      { id: 't1', name: 'alpha', description: 'a' },
      { id: 't2', name: 'zeta', description: '' },
    ]);
    applyDetailOp(draft, rename, null, '');
    expect(draft.tags.map((t: { id: string; name: string }) => `${t.id}:${t.name}`)).toEqual([
      't1:beta',
      't2:zeta',
    ]);
    expect(draft.tags[0].description).toBe('renamed');
  });

  it('a tag the draft has never seen joins the vocabulary (create race)', () => {
    const draft = detail([]);
    applyDetailOp(draft, rename, null, '');
    expect(draft.tags.map((t) => t.id)).toEqual(['t1']);
  });

  it('the echo matches only the durable snapshot that carries the rename', () => {
    expect(
      echoDetailOp(detail([{ id: 't1', name: 'alpha', description: 'a' }]), rename, null),
    ).toBe(false);
    expect(
      echoDetailOp(detail([{ id: 't1', name: 'beta', description: 'renamed' }]), rename, null),
    ).toBe(true);
    // A stale name with the new description (or vice versa) is not the echo.
    expect(echoDetailOp(detail([{ id: 't1', name: 'beta', description: 'a' }]), rename, null)).toBe(
      false,
    );
  });

  it('describes the rename in the person’s words (#121)', () => {
    expect(describeWorkspaceOp(rename, wsDescribeContext(detail([])))).toBe(
      'rename the tag to “beta”',
    );
  });

  it('the merge consults the guard on its entity key (#134 slice 3)', () => {
    const draft = detail([
      { id: 't1', name: 'beta', description: 'renamed' },
      { id: 't2', name: 'zeta', description: '' },
    ]);
    // A stale snapshot whose read predates the op — the guard holds.
    mergeWorkspaceDetail(
      draft,
      detail([
        { id: 't1', name: 'alpha', description: 'a' },
        { id: 't2', name: 'zeta', description: '' },
      ]),
      new Set([tagGuard('t1')]),
    );
    expect(draft.tags.find((t) => t.id === 't1')?.name).toBe('beta');
    // Released, the durable value lands.
    mergeWorkspaceDetail(draft, detail([{ id: 't1', name: 'alpha', description: 'a' }]), new Set());
    expect(draft.tags.find((t) => t.id === 't1')?.name).toBe('alpha');
  });
});

// ── member-renamed (#134) ──────────────────────────────────────────────────
// The profile rename's targeted relay payload: the member id and the new
// display name only. Receivers patch the store's roster row (the one
// write that repaints roster rows, @mention chips and assignee faces)
// and hold the detail draft's row as a provisional until the durable
// poll confirms — the tag-changed shape at the member level.

const memberDetail = (displayName: string): WorkspaceDetail => ({
  ...detail([]),
  members: [
    {
      user_id: 'u2',
      person_id: 'u2',
      role: 'member',
      display_name: displayName,
      username: null,
      email: 'vic@example.test',
      avatar_url: null,
      created_at: '2026-01-01T00:00:00Z',
    },
  ],
});

const memberRename: WorkspaceOpPayload = {
  kind: 'member-renamed',
  userId: 'u2',
  displayName: 'Vic Renamed',
};

describe('member-renamed op (#134)', () => {
  it('is a known op kind, guarded by the member id, with no temp ids', () => {
    expect(WS_OPS_KNOWN.has('member-renamed')).toBe(true);
    expect(guardsForDetailOp(memberRename, null)).toEqual(['u2']);
    expect(tempIdsForDetailOp(memberRename)).toEqual([]);
  });

  it('patches only the display name — role, email and joined-at stay', () => {
    const draft = memberDetail('Vic Viewer');
    applyDetailOp(draft, memberRename, null, '');
    const member = draft.members.find((m) => m.user_id === 'u2');
    expect(member?.display_name).toBe('Vic Renamed');
    expect(member?.role).toBe('member');
    expect(member?.email).toBe('vic@example.test');
    expect(member?.created_at).toBe('2026-01-01T00:00:00Z');
  });

  it('a member the draft has never seen is untouched (the roster invents nothing)', () => {
    const draft = detail([]);
    applyDetailOp(draft, memberRename, null, '');
    expect(draft.members).toEqual([]);
  });

  it('the echo matches only the durable snapshot that carries the rename', () => {
    expect(echoDetailOp(memberDetail('Vic Viewer'), memberRename, null)).toBe(false);
    expect(echoDetailOp(memberDetail('Vic Renamed'), memberRename, null)).toBe(true);
    // The member gone (removed meanwhile) — nothing to confirm.
    expect(echoDetailOp(detail([]), memberRename, null)).toBe(false);
  });

  it('a cleared display name rides the payload as null', () => {
    const cleared: WorkspaceOpPayload = { kind: 'member-renamed', userId: 'u2', displayName: null };
    const draft = memberDetail('Vic Viewer');
    applyDetailOp(draft, cleared, null, '');
    expect(draft.members.find((m) => m.user_id === 'u2')?.display_name).toBeNull();
  });

  it('the merge consults the guard on the member id', () => {
    const draft = memberDetail('Vic Renamed');
    // A stale snapshot whose read predates the op — the guard holds.
    mergeWorkspaceDetail(draft, memberDetail('Vic Viewer'), new Set(['u2']));
    expect(draft.members.find((m) => m.user_id === 'u2')?.display_name).toBe('Vic Renamed');
    // Released, the durable value lands.
    mergeWorkspaceDetail(draft, memberDetail('Vic Viewer'), new Set());
    expect(draft.members.find((m) => m.user_id === 'u2')?.display_name).toBe('Vic Viewer');
  });
});

// ── revokeRemovesMyAccess (#123) ───────────────────────────────────────────
// The access-loss decision point: a relayed revocation aimed at THIS
// viewer evicts optimistically (the board route's hadAccess effect, the
// dashboard's list drop); role-based access never ends, and the durable
// snapshot re-adds a board a wrong hint dropped.

const revokeCtx = (overrides: Partial<Parameters<typeof revokeRemovesMyAccess>[1]> = {}) => ({
  meId: 'u1',
  boardOwnerId: 'owner1',
  myRole: 'member' as const,
  myTeamIds: new Set(['tm1']),
  teamGrants: [{ teamId: 'tm1', access: 'view' as const }],
  ...overrides,
});

describe('revokeRemovesMyAccess (#123)', () => {
  it('a personal revoke aimed at me ends my access', () => {
    expect(
      revokeRemovesMyAccess(
        { kind: 'access-changed', boardId: 'b1', userId: 'u1', access: null },
        revokeCtx(),
      ),
    ).toBe(true);
  });

  it('a personal revoke aimed at someone else never evicts me', () => {
    expect(
      revokeRemovesMyAccess(
        { kind: 'access-changed', boardId: 'b1', userId: 'u2', access: null },
        revokeCtx(),
      ),
    ).toBe(false);
  });

  it('a grant never evicts', () => {
    expect(
      revokeRemovesMyAccess(
        { kind: 'access-changed', boardId: 'b1', userId: 'u1', access: 'view' },
        revokeCtx(),
      ),
    ).toBe(false);
  });

  it('role-based access never ends: the board owner and ws owners/admins stay', () => {
    const op = { kind: 'access-changed' as const, boardId: 'b1', userId: 'u1', access: null };
    expect(revokeRemovesMyAccess(op, revokeCtx({ boardOwnerId: 'u1' }))).toBe(false);
    expect(revokeRemovesMyAccess(op, revokeCtx({ myRole: 'admin' }))).toBe(false);
    expect(revokeRemovesMyAccess(op, revokeCtx({ myRole: 'owner' }))).toBe(false);
  });

  it('a team-grant revoke for one of my teams evicts when no other grant covers me', () => {
    const op = { kind: 'team-access' as const, boardId: 'b1', teamId: 'tm1', access: null };
    expect(revokeRemovesMyAccess(op, revokeCtx())).toBe(true);
    // Another visible grant for another of my teams keeps me on.
    expect(
      revokeRemovesMyAccess(
        op,
        revokeCtx({
          myTeamIds: new Set(['tm1', 'tm2']),
          teamGrants: [{ teamId: 'tm2', access: 'edit' }],
        }),
      ),
    ).toBe(false);
    // A grant for a team I am NOT in does not.
    expect(
      revokeRemovesMyAccess(op, revokeCtx({ teamGrants: [{ teamId: 'tm9', access: 'edit' }] })),
    ).toBe(true);
  });

  it('a team-grant revoke for a team I am not in never evicts me', () => {
    expect(
      revokeRemovesMyAccess(
        { kind: 'team-access', boardId: 'b1', teamId: 'tm2', access: null },
        revokeCtx(),
      ),
    ).toBe(false);
  });

  it('without a viewer id nothing evicts', () => {
    expect(
      revokeRemovesMyAccess(
        { kind: 'access-changed', boardId: 'b1', userId: 'u1', access: null },
        revokeCtx({ meId: null }),
      ),
    ).toBe(false);
  });
});

// ── grantGrowsBoardContext (#123) ──────────────────────────────────────────
// The grant-side half of the lock context: the workspace detail's live
// board set grows the page's one-shot board list in-frame (a granted
// board's chips unlock, the # menu gains it) — growth only, so the
// stale-while-revalidate detail can never re-lock live chips.

describe('grantGrowsBoardContext (#123)', () => {
  const list = (ids: string[]) => ids.map((id) => ({ id, name: `board ${id}` }));

  it('a granted board joins the context in-frame', () => {
    expect(grantGrowsBoardContext(list(['b1', 'b2']), list(['b1', 'b2', 'b3']))).toEqual([
      { id: 'b1', name: 'board b1' },
      { id: 'b2', name: 'board b2' },
      { id: 'b3', name: 'board b3' },
    ]);
  });

  it('no growth — the context is untouched (null, no signal write)', () => {
    expect(grantGrowsBoardContext(list(['b1']), list(['b1']))).toBeNull();
    // The detail never having fewer boards than the context is the norm.
    expect(grantGrowsBoardContext(list(['b1', 'b2']), list(['b1']))).toBeNull();
  });

  it('growth only: a board the detail lacks stays in the context', () => {
    // A cached detail older than the one-shot list must not re-lock the
    // chips the one-shot (RLS-fresh) read already unlocked.
    expect(grantGrowsBoardContext(list(['b1', 'b2']), list(['b1']))).toBeNull();
  });

  it('an already-known board never re-enters the context', () => {
    expect(grantGrowsBoardContext(list(['b1']), list(['b1', 'b1']))).toBeNull();
  });

  it('an empty context grows from the detail once the one-shot fetch lands', () => {
    expect(grantGrowsBoardContext([], list(['b9']))).toEqual([{ id: 'b9', name: 'board b9' }]);
  });
});

// ── openBoardAccessLost (#123) ─────────────────────────────────────────────
// The in-frame 403 verdict for the OPEN board: the optimistic twin of
// revokeRemovesMyAccess — a viewer who HAD access and now shows none on
// the live view sees the 403 face instead of being navigated away.

describe('openBoardAccessLost (#123)', () => {
  it('a viewer who had access and now shows none sees the 403 face', () => {
    expect(
      openBoardAccessLost({ access: null, hadAccess: true, myRole: 'member', isBoardOwner: false }),
    ).toBe(true);
  });

  it('a grant keeps the board live (and re-opens a lost board)', () => {
    expect(
      openBoardAccessLost({
        access: 'view',
        hadAccess: true,
        myRole: 'member',
        isBoardOwner: false,
      }),
    ).toBe(false);
    expect(
      openBoardAccessLost({
        access: 'edit',
        hadAccess: false,
        myRole: 'member',
        isBoardOwner: false,
      }),
    ).toBe(false);
  });

  it('a still-loading view has lost nothing', () => {
    expect(
      openBoardAccessLost({
        access: null,
        hadAccess: false,
        myRole: 'member',
        isBoardOwner: false,
      }),
    ).toBe(false);
  });

  it('role-based access never ends: the board owner and ws owners/admins stay', () => {
    expect(
      openBoardAccessLost({ access: null, hadAccess: true, myRole: 'member', isBoardOwner: true }),
    ).toBe(false);
    expect(
      openBoardAccessLost({ access: null, hadAccess: true, myRole: 'admin', isBoardOwner: false }),
    ).toBe(false);
    expect(
      openBoardAccessLost({ access: null, hadAccess: true, myRole: 'owner', isBoardOwner: false }),
    ).toBe(false);
  });
});
