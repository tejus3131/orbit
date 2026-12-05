// Entity store tests — Phase 1's L2 core (ADR-1). The behaviors the
// canonical test depends on: one write updates every selector in the
// same pass, partial rows never clobber richer ones, and re-ingesting
// unchanged snapshots churns nothing.
//
// Solid 2 discipline: the store is created inside a root (its selectors
// need an owner), but WRITES happen from the test body — reactive
// writes inside an owned scope throw in dev, exactly like the app rule.
import { afterEach, describe, expect, it } from 'vitest';
import { createEffect, createRoot, flush } from 'solid-js';

import { createEntityStore, type EntityStore, type TagEntity } from './entity-store';
import { __testAge, cacheClear, cacheGet, cacheSetUser } from './cache';
import { setTelemetryRuntimeForTests, type TelemetryRuntime } from './telemetry';
import type { BoardSnapshot, CardView, ListRow } from './boards';
import type { WorkspaceDetail } from './workspaces';

/** cachePut is fire-and-forget; tests wait a macrotask for the write. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

/** A store under a root that outlives the test (disposed by the caller). */
function makeStore(): { store: EntityStore; dispose: () => void } {
  let store!: EntityStore;
  const dispose = createRoot((d) => {
    store = createEntityStore();
    return d;
  });
  return { store, dispose };
}

// ── fixtures ─────────────────────────────────────────────────────────────

const lists = (): ListRow[] => [
  {
    id: 'l1',
    board_id: 'b1',
    name: 'To do',
    position: 1,
    created_at: '',
    client_op: null,
    description: '',
    deleted_at: null,
    deleted_by: null,
  },
];

const card = (id: string, tags: Array<{ id: string; name: string }>): CardView => ({
  id,
  board_id: 'b1',
  list_id: 'l1',
  title: id,
  description: '',
  position: 1,
  created_by: 'u1',
  created_at: '',
  updated_at: '',
  client_op: null,
  number: null,
  resolved_at: null,
  resolved_by: null,
  comment_count: 0,
  last_comment_at: null,
  priority: null,
  tags,
  assignees: [],
});

const boardSnapshot = (cards: CardView[]): BoardSnapshot => ({
  board: {
    id: 'b1',
    name: 'Board',
    owner_id: 'u1',
    workspace_id: 'ws1',
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: lists(),
  cards,
  revision: 1,
  myAccess: 'edit',
  denied: false,
});

/** The server's denied shape: the EMPTY_BOARD placeholder row (the id
 *  survives, everything else is empty, `workspace_id` is null) with
 *  nothing else to show — what `snapshot()` yields a caller with no
 *  access (boards.ts). */
const deniedSnapshot = (): BoardSnapshot => ({
  board: {
    id: 'b1',
    name: '',
    owner_id: '',
    workspace_id: null,
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: [],
  cards: [],
  revision: 1,
  myAccess: null,
  denied: true,
});

/** The telemetry fake: the malformed-shape report is the observable
 *  (the same shape telemetry.test.tsx drives). */
function fakeRuntime(): {
  runtime: TelemetryRuntime;
  captured: Array<{ event: string; properties: Record<string, unknown> }>;
} {
  const captured: Array<{ event: string; properties: Record<string, unknown> }> = [];
  return {
    captured,
    runtime: {
      identify: () => {},
      reset: () => {},
      setPersonPropertiesForFlags: () => {},
      resetPersonPropertiesForFlags: () => {},
      reloadFeatureFlags: () => {},
      capture: (event, properties) => captured.push({ event, properties: properties ?? {} }),
      register: () => {},
    },
  };
}

const wsDetail = (
  tags: Array<{ id: string; name: string; description: string }>,
): WorkspaceDetail => ({
  workspace: { id: 'ws1', name: 'WS', invite_domains: [], board_creation: 'team_admins' },
  myRole: 'admin',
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

// ── the store ─────────────────────────────────────────────────────────────

describe('entity store', () => {
  afterEach(async () => {
    cacheClear();
    cacheSetUser('');
    setTelemetryRuntimeForTests(null);
    await settle();
  });

  it('upserts tags; tagById resolves them', () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [{ id: 't1', name: 'urgent', description: 'asap' }]);
    flush();
    expect(store.tagById('t1')).toEqual({
      id: 't1',
      workspace_id: 'ws1',
      name: 'urgent',
      description: 'asap',
    });
    expect(store.tagById('missing')).toBeUndefined();
    dispose();
  });

  it('a rename is one write — every selector re-evaluates in the same pass', () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [{ id: 't1', name: 'old' }]);

    // A selector watching the tag — the chip's read, in miniature.
    const seen: Array<string | undefined> = [];
    const watch = createRoot((d) => {
      createEffect(
        () => store.tagById('t1')?.name,
        (name) => {
          seen.push(name);
        },
      );
      return d;
    });
    flush();

    // The canonical test's core: ONE write lands, the selector moves.
    store.writeTags('ws1', [{ id: 't1', name: 'new' }]);
    flush();
    expect(seen).toEqual(['old', 'new']);

    watch();
    dispose();
  });

  it('unchanged re-ingests keep row identity — no selector churn', () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [{ id: 't1', name: 'urgent' }]);
    flush();
    const before = store.tagById('t1');
    store.writeTags('ws1', [{ id: 't1', name: 'urgent' }]);
    flush();
    expect(store.tagById('t1')).toBe(before);
    dispose();
  });

  it('partial rows (id + name) fill gaps but never clobber richer rows', () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [{ id: 't1', name: 'urgent', description: 'asap' }]);
    flush();
    // A card's chips carry id + name only — the description survives.
    store.writeTags('ws1', [{ id: 't1', name: 'urgent' }]);
    flush();
    expect(store.tagById('t1')?.description).toBe('asap');
    // The name (the mutable part) still updates from the partial row.
    store.writeTags('ws1', [{ id: 't1', name: 'renamed' }]);
    flush();
    expect(store.tagById('t1')).toMatchObject({ name: 'renamed', description: 'asap' });
    dispose();
  });

  it('tagsOfWorkspace lists the vocabulary, name-sorted, and rebuild prunes', () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [
      { id: 't2', name: 'beta' },
      { id: 't1', name: 'alpha' },
    ]);
    flush();
    expect(store.tagsOfWorkspace('ws1').map((t) => t.name)).toEqual(['alpha', 'beta']);

    // A later partial ingest (a board's chips) ADDS to the index…
    store.writeTags('ws1', [{ id: 't3', name: 'gamma' }]);
    flush();
    expect(store.tagsOfWorkspace('ws1').map((t) => t.name)).toEqual(['alpha', 'beta', 'gamma']);
    // …a full vocabulary snapshot REPLACES it (t2 fell out).
    store.writeTags('ws1', [{ id: 't1', name: 'alpha' }], { rebuild: true });
    flush();
    expect(store.tagsOfWorkspace('ws1').map((t) => t.name)).toEqual(['alpha']);
    // The pruned row itself survives — another board may still link it.
    expect(store.tagById('t2')?.name).toBe('beta');
    // A rename re-sorts the read without touching the index.
    store.writeTags('ws1', [{ id: 't1', name: 'zeta' }]);
    flush();
    expect(store.tagsOfWorkspace('ws1').map((t) => t.name)).toEqual(['zeta']);
    dispose();
  });

  it('join rows: links derive tagsOfCard; a rename flows through them', () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [
      { id: 't1', name: 'alpha' },
      { id: 't2', name: 'beta' },
    ]);
    store.writeCardTagLinks('c1', ['t1', 't2']);
    flush();
    expect(store.tagsOfCard('c1').map((t) => t.name)).toEqual(['alpha', 'beta']);
    expect(store.tagsOfCard('unknown')).toEqual([]);

    // Replacing the link set (a snapshot is authoritative per card).
    store.writeCardTagLinks('c1', ['t2']);
    flush();
    expect(store.tagsOfCard('c1').map((t) => t.name)).toEqual(['beta']);

    // The rename: one tag write, the derived card view moves with it.
    store.writeTags('ws1', [{ id: 't2', name: 'renamed' }]);
    flush();
    expect(store.tagsOfCard('c1').map((t) => t.name)).toEqual(['renamed']);
    dispose();
  });

  it('ingestBoardSnapshot extracts tag entities and join rows from chips', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(
      boardSnapshot([
        card('c1', [
          { id: 't1', name: 'alpha' },
          { id: 't2', name: 'beta' },
        ]),
        card('c2', [{ id: 't1', name: 'alpha' }]),
      ]),
    );
    flush();
    expect(store.tagById('t1')?.name).toBe('alpha');
    expect(store.tagsOfCard('c1').map((t) => t.id)).toEqual(['t1', 't2']);
    expect(store.tagsOfCard('c2').map((t) => t.id)).toEqual(['t1']);
    expect(store.tagsOfWorkspace('ws1').map((t) => t.name)).toEqual(['alpha', 'beta']);
    dispose();
  });

  // ── the ingest boundary: every snapshot shape lands or is skipped ───
  // #231: the ingest runs inside the engine's merge effect, where a
  // throw is uncaught and halts reactivity — the view never lands. The
  // boundary must tolerate every shape the wire can hand it, and report
  // (never throw on) the shapes the server never sends.

  it('a denied snapshot (the EMPTY_BOARD placeholder) ingests its zero chips, silently', () => {
    const { store, dispose } = makeStore();
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    store.ingestBoardSnapshot(deniedSnapshot());
    flush();
    expect(store.tagsOfWorkspace('ws1')).toEqual([]);
    // A legitimate shape — denied boards are the server's own contract.
    expect(captured).toEqual([]);
    dispose();
  });

  it('an empty snapshot (a board with no cards) ingests nothing, silently', () => {
    const { store, dispose } = makeStore();
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    store.ingestBoardSnapshot(boardSnapshot([]));
    flush();
    expect(store.tagById('t1')).toBeUndefined();
    expect(captured).toEqual([]);
    dispose();
  });

  it('a partial snapshot without its board is skipped and reported, not thrown (#231)', () => {
    const { store, dispose } = makeStore();
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    // The exact wild shape: the card data arrived, the board did not —
    // `snapshot.board.workspace_id` used to throw here.
    store.ingestBoardSnapshot({
      ...boardSnapshot([card('c1', [{ id: 't1', name: 'alpha' }])]),
      board: undefined,
    } as unknown as BoardSnapshot);
    flush();
    // Skipped, not half-ingested: a snapshot that lost its board may
    // have lost what its cards mean too.
    expect(store.tagById('t1')).toBeUndefined();
    expect(store.tagsOfCard('c1')).toEqual([]);
    expect(captured).toEqual([
      { event: 'sync_ingest_malformed', properties: { shape: 'no_board' } },
    ]);
    dispose();
  });

  it('a null snapshot is skipped and reported, not thrown', () => {
    const { store, dispose } = makeStore();
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    store.ingestBoardSnapshot(null as unknown as BoardSnapshot);
    flush();
    expect(captured).toEqual([{ event: 'sync_ingest_malformed', properties: { shape: 'null' } }]);
    dispose();
  });

  it('a snapshot without its cards is skipped and reported', () => {
    const { store, dispose } = makeStore();
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    store.ingestBoardSnapshot({
      ...boardSnapshot([card('c1', [{ id: 't1', name: 'alpha' }])]),
      cards: undefined,
    } as unknown as BoardSnapshot);
    flush();
    expect(store.tagsOfCard('c1')).toEqual([]);
    expect(captured).toEqual([
      { event: 'sync_ingest_malformed', properties: { shape: 'no_cards' } },
    ]);
    dispose();
  });

  it('a malformed snapshot never poisons the next good one — the store recovers', () => {
    const { store, dispose } = makeStore();
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    // The #231 wild order: a boardless snapshot (whose throw used to
    // halt reactivity — nothing after it ever landed), then a good one.
    store.ingestBoardSnapshot({
      ...boardSnapshot([card('c1', [{ id: 't1', name: 'alpha' }])]),
      board: undefined,
    } as unknown as BoardSnapshot);
    store.ingestBoardSnapshot(boardSnapshot([card('c2', [{ id: 't2', name: 'beta' }])]));
    flush();
    // The malformed shape's tags never landed; the good one's did.
    expect(store.tagById('t1')).toBeUndefined();
    expect(store.tagsOfCard('c2').map((t) => t.id)).toEqual(['t2']);
    expect(captured).toEqual([
      { event: 'sync_ingest_malformed', properties: { shape: 'no_board' } },
    ]);
    dispose();
  });

  it('ingestWorkspaceDetail rebuilds the vocabulary index', () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [{ id: 't-old', name: 'stale' }]);
    store.ingestWorkspaceDetail(wsDetail([{ id: 't1', name: 'alpha', description: 'a' }]));
    flush();
    expect(store.tagsOfWorkspace('ws1').map((t) => t.name)).toEqual(['alpha']);
    expect(store.tagById('t1')?.description).toBe('a');
    dispose();
  });

  // #243 — a durable snapshot whose read started before a relayed rename
  // committed carries the OLD name; the engine hands the op's guards to
  // the ingest so the guarded row keeps the value the op wrote.
  it('ingestWorkspaceDetail keeps a guarded row at its local value', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(wsDetail([{ id: 't1', name: 'alpha', description: 'a' }]));
    flush();
    // The relay op lands first: the store holds the new name.
    store.writeTags('ws1', [{ id: 't1', name: 'beta', description: 'a' }]);
    flush();
    // Then the stale snapshot lands with the op's guard still held.
    store.ingestWorkspaceDetail(
      wsDetail([{ id: 't1', name: 'alpha', description: 'a' }]),
      new Set(['t1']),
    );
    flush();
    expect(store.tagById('t1')?.name).toBe('beta');
    // Unguarded rows still update, and the guarded id stays indexed.
    store.ingestWorkspaceDetail(
      wsDetail([
        { id: 't1', name: 'alpha', description: 'a' },
        { id: 't2', name: 'gamma', description: '' },
      ]),
      new Set(['t1']),
    );
    flush();
    expect(store.tagById('t1')?.name).toBe('beta');
    expect(store.tagsOfWorkspace('ws1').map((t) => t.id)).toEqual(['t1', 't2']);
    dispose();
  });

  it('clear drops everything (the account-switch path)', () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [{ id: 't1', name: 'alpha' }]);
    store.writeCardTagLinks('c1', ['t1']);
    store.clear();
    flush();
    expect(store.tagById('t1')).toBeUndefined();
    expect(store.tagsOfCard('c1')).toEqual([]);
    expect(store.tagsOfWorkspace('ws1')).toEqual([]);
    dispose();
  });

  it('write-through caches tag rows under their type:id key', async () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [{ id: 't1', name: 'urgent', description: 'asap' }]);
    await settle();
    expect(await cacheGet<TagEntity>('tag:t1')).toEqual({
      id: 't1',
      workspace_id: 'ws1',
      name: 'urgent',
      description: 'asap',
    });
    dispose();
  });

  it('unchanged re-ingests skip the cache write — changed rows still land', async () => {
    const { store, dispose } = makeStore();
    store.writeTags('ws1', [{ id: 't1', name: 'urgent' }]);
    await settle();
    // Age the cached entry past the TTL. If the unchanged re-ingest below
    // rewrote it, the read would be fresh again — that's the
    // discriminator: a skipped write leaves the aged entry to expire.
    await __testAge('tag:t1', 31 * 24 * 60 * 60 * 1000);
    store.writeTags('ws1', [{ id: 't1', name: 'urgent' }]);
    await settle();
    expect(await cacheGet<TagEntity>('tag:t1')).toBeNull();

    // A CHANGED row still write-throughs.
    store.writeTags('ws1', [{ id: 't1', name: 'renamed' }]);
    await settle();
    expect((await cacheGet<TagEntity>('tag:t1'))?.name).toBe('renamed');
    dispose();
  });
});
