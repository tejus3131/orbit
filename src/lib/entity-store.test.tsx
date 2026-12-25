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

import {
  createEntityStore,
  type CardEntity,
  type EntityStore,
  type ListEntity,
  type MemberEntity,
  type TagEntity,
  type TeamEntity,
} from './entity-store';
import { cardGuard, listGuard, tagGuard } from './sync';
import { __testAge, cacheClear, cacheGet, cachePut, cacheSetUser } from './cache';
import { setTelemetryRuntimeForTests, type TelemetryRuntime } from './telemetry';
import type { BoardSnapshot, BoardSummary, BoardsSnapshot, CardView, ListRow } from './boards';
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
    column_id: 'col',
    resolves_cards: false,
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
  links: [],
  claim: null,
  status_line: '',
  needs_you: false,
  questions: [],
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
    created_by: 'u1',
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
    created_by: '',
    workspace_id: '',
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
      new Set([tagGuard('t1')]),
    );
    flush();
    expect(store.tagById('t1')?.name).toBe('beta');
    // Unguarded rows still update, and the guarded id stays indexed.
    store.ingestWorkspaceDetail(
      wsDetail([
        { id: 't1', name: 'alpha', description: 'a' },
        { id: 't2', name: 'gamma', description: '' },
      ]),
      new Set([tagGuard('t1')]),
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

// ── cards + lists (#134 phase 2) ───────────────────────────────────────────

describe('entity store — cards and lists', () => {
  afterEach(async () => {
    cacheClear();
    cacheSetUser('');
    setTelemetryRuntimeForTests(null);
    await settle();
  });

  /** A list row with a configurable position. */
  const listAt = (id: string, position: number): ListRow => ({
    id,
    board_id: 'b1',
    name: id,
    position,
    created_at: '',
    client_op: null,
    description: '',
    deleted_at: null,
    deleted_by: null,
    column_id: 'col',
    resolves_cards: false,
  });

  /** A card row with a configurable list and position. */
  const cardAt = (id: string, listId: string, position: number): CardView => ({
    id,
    board_id: 'b1',
    list_id: listId,
    title: `card ${id}`,
    description: '',
    position,
    created_by: 'u1',
    created_at: '',
    updated_at: '',
    client_op: null,
    number: null,
    resolved_at: null,
    resolved_by: null,
    links: [],
    claim: null,
    status_line: '',
    needs_you: false,
    questions: [],
    comment_count: 0,
    last_comment_at: null,
    priority: null,
    tags: [],
    assignees: [],
  });

  const snapshotWith = (lists: ListRow[], cards: CardView[]): BoardSnapshot => ({
    board: {
      id: 'b1',
      name: 'Board',
      created_by: 'u1',
      workspace_id: 'ws1',
      created_at: '',
      updated_at: '',
      client_op: null,
      description: '',
      access_delegation: false,
      retired_at: null,
      retired_by: null,
    },
    lists,
    cards,
    revision: 1,
    myAccess: 'edit',
    denied: false,
  });

  it('ingest normalizes lists and cards into id-keyed entities', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(
      snapshotWith(
        [listAt('l1', 1), listAt('l2', 2)],
        [cardAt('c1', 'l1', 2), cardAt('c2', 'l1', 1)],
      ),
    );
    flush();
    // The row derives by id; the embedded chips never ride it (the tags
    // derive from the links — the same rule as the tag names).
    const card = store.cardById('c1');
    expect(card).toMatchObject({ id: 'c1', list_id: 'l1', title: 'card c1', position: 2 });
    expect(card).not.toHaveProperty('tags');
    // The membership index: cardsOfList resolves and POSITION-SORTS at
    // read time, matching the view merge's own order (sortBoardDraft).
    expect(store.cardsOfList('l1').map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(store.cardsOfList('l2')).toEqual([]);
    expect(store.cardsOfList('unknown')).toEqual([]);
    expect(store.cardById('unknown')).toBeUndefined();
    dispose();
  });

  it('a re-ingested unchanged snapshot churns no references', () => {
    const { store, dispose } = makeStore();
    const first = [cardAt('c1', 'l1', 1), cardAt('c2', 'l1', 2)];
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], first));
    flush();
    const before = store.cardsOfList('l1');
    // The poll re-ingests the same board every cycle: every row keeps
    // its identity, or every watching selector would re-run for nothing.
    store.ingestBoardSnapshot(
      snapshotWith(
        [listAt('l1', 1)],
        first.map((c) => ({ ...c })),
      ),
    );
    flush();
    const after = store.cardsOfList('l1');
    expect(after.map((c) => c.id)).toEqual(before.map((c) => c.id));
    for (let i = 0; i < before.length; i++) expect(after[i]).toBe(before[i]);
    // A CHANGED row lands as a new reference (the write is the change).
    store.ingestBoardSnapshot(
      snapshotWith(
        [listAt('l1', 1)],
        first.map((c) => (c.id === 'c1' ? { ...c, title: 'renamed' } : { ...c })),
      ),
    );
    flush();
    expect(store.cardById('c1')?.title).toBe('renamed');
    expect(store.cardById('c2')?.title).toBe('card c2');
    dispose();
  });

  it('a snapshot is authoritative for the board it carries — vanished entries leave the index', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(
      snapshotWith([listAt('l1', 1), listAt('l2', 2)], [cardAt('c1', 'l1', 1)]),
    );
    flush();
    // The next snapshot carries one list fewer and no cards (a list
    // deleted elsewhere): the rebuild drops the membership — no ghost
    // index. The rows themselves stay (tags' rule: another surface may
    // still reach them; the next durable emission re-ingests what is
    // really gone).
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], []));
    flush();
    expect(store.cardsOfList('l1')).toEqual([]);
    expect(store.cardById('c1')).toBeDefined();
    // And a moved-back card re-enters through the same snapshot path.
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]));
    flush();
    expect(store.cardsOfList('l1').map((c) => c.id)).toEqual(['c1']);
    dispose();
  });

  it('ingest keeps a guarded card at its local value (#243, entity-keyed guards)', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]));
    flush();
    // The op lands first: the store holds the optimistic patch.
    store.writeBoardOp({ kind: 'update-card', cardId: 'c1', title: 'renamed' }, 'now');
    flush();
    // Then the stale snapshot lands with the op's guard still held —
    // the engine's keep set carries the ENTITY key (`card:<id>`, #134),
    // the store row the in-flight write owns.
    store.ingestBoardSnapshot(
      snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]),
      new Set([cardGuard('c1')]),
    );
    flush();
    expect(store.cardById('c1')?.title).toBe('renamed');
    // The guard released, the durable state wins again.
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]));
    flush();
    expect(store.cardById('c1')?.title).toBe('card c1');
    dispose();
  });

  it('ingest carries the ADR-7 counters as id-keyed entities (#134 closeout)', () => {
    const { store, dispose } = makeStore();
    const card = { ...cardAt('c1', 'l1', 1), comment_count: 3, last_comment_at: 't9' };
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [card]));
    flush();
    expect(store.counterByCard('c1')).toEqual({
      card_id: 'c1',
      comment_count: 3,
      last_comment_at: 't9',
    });
    // The card row carries no embedded copy — the counter is the ONE
    // reference (the same rule that moved the tags off the row).
    expect(store.cardById('c1')).not.toHaveProperty('comment_count');
    // An unchanged re-ingest keeps the row's identity (the poll's whole-
    // board re-ingest must not re-run every badge).
    const before = store.counterByCard('c1');
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [card]));
    flush();
    expect(store.counterByCard('c1')).toBe(before);
    dispose();
  });

  it('ingest keeps a guarded cards COUNTER at its op value (#243)', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]));
    flush();
    // The comment op lands first: the store's counter holds the bump.
    store.writeBoardOp(
      {
        kind: 'comment-created',
        tempId: 'm1',
        cardId: 'c1',
        body: 'hi',
        author: 'u1',
        authorId: 'u1',
        avatarUrl: null,
        createdAt: 't1',
        clientOp: 'co1',
        countBefore: 0,
      },
      'now',
    );
    flush();
    // Then the stale snapshot (read before the comment) lands with the
    // op's guard still held — the counter keeps the op's value, exactly
    // like the card row it hangs off.
    store.ingestBoardSnapshot(
      snapshotWith([listAt('l1', 1)], [{ ...cardAt('c1', 'l1', 1), comment_count: 0 }]),
      new Set([cardGuard('c1')]),
    );
    flush();
    expect(store.counterByCard('c1')?.comment_count).toBe(1);
    // The guard released, the durable state wins again.
    store.ingestBoardSnapshot(
      snapshotWith([listAt('l1', 1)], [{ ...cardAt('c1', 'l1', 1), comment_count: 0 }]),
    );
    flush();
    expect(store.counterByCard('c1')?.comment_count).toBe(0);
    dispose();
  });

  it('counters are not cached — the snapshot refills them for free (ADR-2, #135)', async () => {
    const { store, dispose } = makeStore();
    const card = { ...cardAt('c1', 'l1', 1), comment_count: 3, last_comment_at: 't9' };
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [card]));
    await settle();
    expect(await cacheGet(`card:${'c1'}`)).not.toHaveProperty('comment_count');
    expect(await cacheGet('counter:c1')).toBeFalsy();
    dispose();
  });

  it('ingest keeps a guarded list at its local value (entity-keyed guards)', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]));
    flush();
    const local = store.cardsOfList('l1');
    // A stale snapshot lands while a list op holds the guard: the local
    // row stays (same shape as the card guard, `list:<id>`).
    store.ingestBoardSnapshot(
      snapshotWith([{ ...listAt('l1', 1), name: 'Stale' }], [cardAt('c1', 'l1', 1)]),
      new Set([listGuard('l1')]),
    );
    flush();
    expect(store.cardsOfList('l1')).toEqual(local);
    // Released, the durable (renamed) row lands.
    store.ingestBoardSnapshot(
      snapshotWith([{ ...listAt('l1', 1), name: 'Stale' }], [cardAt('c1', 'l1', 1)]),
    );
    flush();
    expect(store.cardsOfList('l1')).not.toBe(local);
    dispose();
  });

  it('a raw temp id in the keep set guards nothing durable (creates ingest through)', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]));
    flush();
    // A create's guard is its raw temp id — the store never carries a
    // provisional row, so the echo's durable row must INGEST even while
    // the create is in flight.
    store.ingestBoardSnapshot(
      snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]),
      new Set(['temp-1']),
    );
    flush();
    expect(store.cardById('c1')?.title).toBe('card c1');
    dispose();
  });

  it('writeBoardOp decodes update-card: the row and the link set move together', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(
      snapshotWith([listAt('l1', 1)], [{ ...cardAt('c1', 'l1', 1), tags: [] }]),
    );
    flush();
    store.writeBoardOp(
      {
        kind: 'update-card',
        cardId: 'c1',
        title: 'renamed',
        priority: 'high',
        tags: [
          { id: 't1', name: 'alpha' },
          { id: 't2', name: 'beta' },
        ],
        assignees: ['u9'],
      },
      'now',
    );
    flush();
    const row = store.cardById('c1');
    expect(row).toMatchObject({ title: 'renamed', priority: 'high', assignees: ['u9'] });
    // The tags payload REPLACES the link set, and the chips derive from
    // it — never from an embedded copy.
    expect(store.tagsOfCard('c1').map((t) => t.id)).toEqual(['t1', 't2']);
    // A target the store has never carried (a provisional row, or a
    // card from a board this store has not ingested) is a silent no-op.
    expect(() =>
      store.writeBoardOp({ kind: 'update-card', cardId: 'temp-1', title: 'x' }, 'now'),
    ).not.toThrow();
    expect(store.cardById('temp-1')).toBeUndefined();
    dispose();
  });

  it('writeBoardOp decodes move-card: the row moves and both indexes follow', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(
      snapshotWith(
        [listAt('l1', 1), listAt('l2', 2)],
        [cardAt('c1', 'l1', 1), cardAt('c2', 'l1', 2)],
      ),
    );
    flush();
    store.writeBoardOp({ kind: 'move-card', cardId: 'c1', listId: 'l2', position: 5 }, 'now');
    flush();
    expect(store.cardById('c1')).toMatchObject({ list_id: 'l2', position: 5 });
    // The source list lost the card, the destination gained it — the
    // drag's destination re-sorts at read time.
    expect(store.cardsOfList('l1').map((c) => c.id)).toEqual(['c2']);
    expect(store.cardsOfList('l2').map((c) => c.id)).toEqual(['c1']);
    dispose();
  });

  it('writeBoardOp decodes resolve-card and comment-created onto the row', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]));
    flush();
    store.writeBoardOp(
      {
        kind: 'comment-created',
        tempId: 'm1',
        cardId: 'c1',
        body: 'hi',
        author: 'u1',
        authorId: 'u1',
        avatarUrl: null,
        createdAt: 't1',
        clientOp: 'co1',
        countBefore: 0,
      },
      'now',
    );
    flush();
    // The counter row is the ONE place the comment stats live — the card
    // row carries no copy (one reference, L2 rule 1).
    expect(store.counterByCard('c1')).toEqual({
      card_id: 'c1',
      comment_count: 1,
      last_comment_at: 't1',
    });
    expect(store.cardById('c1')).not.toHaveProperty('comment_count');
    store.writeBoardOp(
      { kind: 'resolve-card', cardId: 'c1', resolved: true, at: 't2', by: 'u1' },
      'now',
    );
    flush();
    expect(store.cardById('c1')).toMatchObject({ resolved_at: 't2', resolved_by: 'u1' });
    store.writeBoardOp(
      { kind: 'resolve-card', cardId: 'c1', resolved: false, at: 't3', by: 'u1' },
      'now',
    );
    flush();
    expect(store.cardById('c1')).toMatchObject({ resolved_at: null, resolved_by: null });
    dispose();
  });

  it('clear drops the cards and lists too', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(snapshotWith([listAt('l1', 1)], [cardAt('c1', 'l1', 1)]));
    flush();
    store.clear();
    flush();
    expect(store.cardById('c1')).toBeUndefined();
    expect(store.cardsOfList('l1')).toEqual([]);
    dispose();
  });
});

// ── members, teams, memberships, access (#134 phase 2, slice 3) ────────────

describe('entity store — members, teams, and access', () => {
  afterEach(async () => {
    cacheClear();
    cacheSetUser('');
    setTelemetryRuntimeForTests(null);
    await settle();
  });

  /** A member row with a configurable joined-at (the roster's sort). */
  const member = (id: string, role: 'owner' | 'admin' | 'member', joinedAt: string) => ({
    user_id: id,
    person_id: id,
    role,
    display_name: id.toUpperCase(),
    email: `${id}@x.dev`,
    avatar_url: null,
    created_at: joinedAt,
  });

  /** A detail with the roster fixtures; tags ride along (ingest is one). */
  const rosterDetail = (): WorkspaceDetail => ({
    ...wsDetail([]),
    members: [member('u1', 'owner', '2026-01-02'), member('u2', 'member', '2026-01-01')],
    teams: [
      {
        id: 'team1',
        name: 'Backend',
        description: 'api',
        members: [
          { user_id: 'u1', role: 'admin' },
          { user_id: 'u2', role: 'member' },
        ],
      },
    ],
    access: { 'b1:u2': 'view' },
    teamAccess: { b1: [{ teamId: 'team1', access: 'edit' }] },
  });

  it('ingest normalizes the roster into id-keyed entities and derived links', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    expect(store.membersOfWorkspace('ws1').map((m) => m.user_id)).toEqual(['u2', 'u1']); // joined-at asc
    expect(store.memberById('u1')?.role).toBe('owner');
    expect(store.teamsOfWorkspace('ws1').map((t) => t.name)).toEqual(['Backend']);
    expect(store.teamMembersOf('team1').map((l) => l.user_id)).toEqual(['u1', 'u2']);
    expect(store.accessOverrideFor('b1', 'u2')?.access).toBe('view');
    expect(store.teamAccessForBoard('b1').map((g) => g.team_id)).toEqual(['team1']);
    dispose();
  });

  it('a role change is one row patch — the roster and the row move together', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    const before = store.memberById('u2');
    store.writeMembers('ws1', [{ user_id: 'u2', role: 'admin' }]);
    flush();
    const after = store.memberById('u2');
    expect(after?.role).toBe('admin');
    expect(after?.email).toBe(before?.email); // the patch never blanks what it doesn't carry
    expect(store.membersOfWorkspace('ws1').map((m) => m.user_id)).toEqual(['u2', 'u1']);
    dispose();
  });

  it('unchanged re-ingests keep row identity — no selector churn', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    const before = store.memberById('u1');
    const teamBefore = store.teamById('team1');
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    expect(store.memberById('u1')).toBe(before);
    expect(store.teamById('team1')).toBe(teamBefore);
    dispose();
  });

  it('a re-ingested detail rebuilds the indexes — vanished rows drop out', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    const next = rosterDetail();
    next.members = next.members.filter((m) => m.user_id !== 'u2');
    next.teams = [];
    next.access = {};
    next.teamAccess = {};
    store.ingestWorkspaceDetail(next);
    flush();
    expect(store.membersOfWorkspace('ws1').map((m) => m.user_id)).toEqual(['u1']);
    expect(store.teamsOfWorkspace('ws1')).toEqual([]);
    expect(store.teamMembersOf('team1')).toEqual([]);
    expect(store.accessOverrideFor('b1', 'u2')).toBeUndefined();
    expect(store.teamAccessForBoard('b1')).toEqual([]);
    dispose();
  });

  it('guarded rows keep their local values — members raw, teams entity-keyed', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    // The relay ops land first: the store holds the new values.
    store.writeMembers('ws1', [{ user_id: 'u2', role: 'admin' }]);
    store.writeTeams('ws1', [{ id: 'team1', name: 'Platform' }]);
    flush();
    // Then the stale snapshot lands with the ops' guards still held.
    store.ingestWorkspaceDetail(rosterDetail(), new Set(['u2', 'team:team1']));
    flush();
    expect(store.memberById('u2')?.role).toBe('admin'); // raw member guard
    expect(store.teamById('team1')?.name).toBe('Platform'); // entity team guard
    dispose();
  });

  it('removeMember drops the row, the index entry, and every access override', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    store.removeMember('u2');
    flush();
    expect(store.memberById('u2')).toBeUndefined();
    expect(store.membersOfWorkspace('ws1').map((m) => m.user_id)).toEqual(['u1']);
    expect(store.accessOverrideFor('b1', 'u2')).toBeUndefined();
    dispose();
  });

  it('removeTeam drops the row, its links, and its access grants', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    store.removeTeam('team1');
    flush();
    expect(store.teamById('team1')).toBeUndefined();
    expect(store.teamMembersOf('team1')).toEqual([]);
    expect(store.teamAccessForBoard('b1')).toEqual([]);
    expect(store.teamsOfWorkspace('ws1')).toEqual([]);
    dispose();
  });

  it('membership patches upsert one link; null removes it', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    store.writeTeamMember('team1', 'u2', 'admin');
    flush();
    expect(store.teamMembersOf('team1').find((l) => l.user_id === 'u2')?.role).toBe('admin');
    store.writeTeamMember('team1', 'u2', null);
    flush();
    expect(store.teamMembersOf('team1').map((l) => l.user_id)).toEqual(['u1']);
    dispose();
  });

  it('clear drops the roster, teams and access too', () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(rosterDetail());
    flush();
    store.clear();
    flush();
    expect(store.membersOfWorkspace('ws1')).toEqual([]);
    expect(store.teamsOfWorkspace('ws1')).toEqual([]);
    expect(store.accessOverrideFor('b1', 'u2')).toBeUndefined();
    expect(store.teamAccessForBoard('b1')).toEqual([]);
    dispose();
  });
});

// ── boards (#134 phase 2, fourth slice) ────────────────────────────────────

describe('entity store — boards', () => {
  afterEach(async () => {
    cacheClear();
    cacheSetUser('');
    setTelemetryRuntimeForTests(null);
    await settle();
  });

  /** A board row with overrides (the full BoardSummary shape). */
  const boardRow = (
    id: string,
    workspaceId: string,
    over: Partial<BoardSummary> = {},
  ): BoardSummary => ({
    id,
    name: `Board ${id}`,
    description: '',
    created_by: 'u1',
    workspace_id: workspaceId,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    client_op: null,
    access_delegation: false,
    retired_at: null,
    retired_by: null,
    ...over,
  });

  const boardsSnapshot = (rows: BoardSummary[]): BoardsSnapshot => ({
    boards: rows,
    access: {},
  });

  it('ingest normalizes the dashboard snapshot into id-keyed rows, newest first', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardsSnapshot(
      boardsSnapshot([
        boardRow('b1', 'ws1', { updated_at: '2026-01-02T00:00:00Z' }),
        boardRow('b2', 'ws1', { updated_at: '2026-01-03T00:00:00Z' }),
        boardRow('b3', 'ws2', { updated_at: '2026-01-01T00:00:00Z' }),
      ]),
    );
    flush();
    expect(store.boardById('b1')?.name).toBe('Board b1');
    // The workspace selector resolves and sorts at read time — the
    // dashboard merge's own order (newest activity on top).
    expect(store.boardsOfWorkspace('ws1').map((row) => row.id)).toEqual(['b2', 'b1']);
    expect(store.boardsOfWorkspace('ws2').map((row) => row.id)).toEqual(['b3']);
    dispose();
  });

  it('a rebuild drops boards the snapshot no longer carries (retired, deleted, access lost)', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardsSnapshot(boardsSnapshot([boardRow('b1', 'ws1'), boardRow('b2', 'ws1')]));
    flush();
    // The next emission carries only b1 — the snapshot is the
    // RLS-filtered authority for every workspace it spans.
    store.ingestBoardsSnapshot(boardsSnapshot([boardRow('b1', 'ws1', { name: 'Renamed' })]));
    flush();
    expect(store.boardsOfWorkspace('ws1').map((row) => row.id)).toEqual(['b1']);
    expect(store.boardById('b1')?.name).toBe('Renamed');
    expect(store.boardById('b2')).toBeUndefined();
    dispose();
  });

  it('a guarded row keeps its local value; a guarded unknown id passes through (#243)', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardsSnapshot(boardsSnapshot([boardRow('b1', 'ws1', { name: 'Local' })]));
    flush();
    // The snapshot's read predates a local write — the guard holds the
    // value the op already wrote.
    store.writeBoards([boardRow('b1', 'ws1', { name: 'Op-renamed' })]);
    flush();
    store.ingestBoardsSnapshot(
      boardsSnapshot([boardRow('b1', 'ws1', { name: 'Stale' })]),
      new Set(['b1']),
    );
    flush();
    expect(store.boardById('b1')?.name).toBe('Op-renamed');
    // A guarded id with no local row (the remove op's decode deleted it)
    // passes the snapshot row through untouched — the view's keyedMerge
    // re-adds it the same way, and the echo settles both.
    store.removeBoard('b2');
    flush();
    store.ingestBoardsSnapshot(
      boardsSnapshot([boardRow('b1', 'ws1', { name: 'Op-renamed' }), boardRow('b2', 'ws1')]),
      new Set(['b1', 'b2']),
    );
    flush();
    expect(store.boardById('b2')?.name).toBe('Board b2');
    dispose();
  });

  it('unchanged rows keep their references (the poll re-ingests every cycle)', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardsSnapshot(boardsSnapshot([boardRow('b1', 'ws1')]));
    flush();
    const before = store.boardById('b1');
    store.ingestBoardsSnapshot(boardsSnapshot([boardRow('b1', 'ws1')]));
    flush();
    expect(store.boardById('b1')).toBe(before);
    dispose();
  });

  it('writeWorkspaceOp mirrors a retire/delete; a create mints no store row', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardsSnapshot(boardsSnapshot([boardRow('b1', 'ws1'), boardRow('b2', 'ws1')]));
    flush();
    // board-created carries a TEMP id — the echo's snapshot ingests the
    // durable row, so the decode never writes a create.
    store.writeWorkspaceOp(
      {
        kind: 'board-created',
        board: boardRow('temp-1', 'ws1', { client_op: 'op-1' }),
      },
      '2026-01-02T00:00:00Z',
    );
    store.writeWorkspaceOp(
      { kind: 'board-retired', boardId: 'b1', name: 'Board b1' },
      '2026-01-02T00:00:00Z',
    );
    flush();
    expect(store.boardById('temp-1')).toBeUndefined();
    expect(store.boardById('b1')).toBeUndefined();
    expect(store.boardsOfWorkspace('ws1').map((row) => row.id)).toEqual(['b2']);
    dispose();
  });

  it('the board-route snapshot ingests its own board row; a denied placeholder never lands', () => {
    const { store, dispose } = makeStore();
    const snapshot = {
      board: boardRow('b9', 'ws1'),
      lists: [],
      cards: [],
      revision: 1,
      myAccess: 'edit',
      denied: false,
    } as unknown as BoardSnapshot;
    store.ingestBoardSnapshot(snapshot);
    flush();
    expect(store.boardById('b9')?.name).toBe('Board b9');
    // An in-flight board rename guards the `board` key: the guarded row
    // keeps the name the op already wrote over the snapshot's stale one.
    store.writeBoards([boardRow('b9', 'ws1', { name: 'Op-renamed' })]);
    flush();
    store.ingestBoardSnapshot(
      { ...snapshot, board: boardRow('b9', 'ws1', { name: 'Stale' }) } as BoardSnapshot,
      new Set(['board']),
    );
    flush();
    expect(store.boardById('b9')?.name).toBe('Op-renamed');
    store.ingestBoardSnapshot({ ...snapshot, denied: true } as BoardSnapshot);
    flush();
    // The denied snapshot's placeholder row never lands: it is not the
    // board — and it must not clobber a real row either.
    expect(store.boardById('b9')?.name).toBe('Op-renamed');
    dispose();
  });

  it('clear drops the boards too', () => {
    const { store, dispose } = makeStore();
    store.ingestBoardsSnapshot(boardsSnapshot([boardRow('b1', 'ws1')]));
    flush();
    store.clear();
    flush();
    expect(store.boardById('b1')).toBeUndefined();
    expect(store.boardsOfWorkspace('ws1')).toEqual([]);
    dispose();
  });
});
describe('entity store — per-entity cache write-through', () => {
  afterEach(async () => {
    cacheClear();
    cacheSetUser('');
    setTelemetryRuntimeForTests(null);
    await settle();
  });

  it('ingest write-throughs card and list rows under their type:id keys', async () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(boardSnapshot([card('c1', [])]));
    flush();
    await settle();
    expect((await cacheGet<CardEntity>('card:c1'))?.title).toBe('c1');
    expect((await cacheGet<ListEntity>('list:l1'))?.id).toBe('l1');
    dispose();
  });

  it("a guarded card caches the value the op wrote, never the snapshot's older read", async () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(boardSnapshot([card('c1', [])]));
    flush();
    // The op lands first: the store (and the cache, through the same
    // write) holds the optimistic patch.
    store.writeBoardOp({ kind: 'update-card', cardId: 'c1', title: 'renamed' }, 'now');
    flush();
    await settle();
    // Then the stale snapshot lands under the op's guard — the store
    // keeps the local row, and the write-through of an unchanged row is
    // a no-op: the cache still holds what the op wrote.
    store.ingestBoardSnapshot(boardSnapshot([card('c1', [])]), new Set([cardGuard('c1')]));
    flush();
    await settle();
    expect(store.cardById('c1')?.title).toBe('renamed');
    expect((await cacheGet<CardEntity>('card:c1'))?.title).toBe('renamed');
    dispose();
  });

  it('unchanged re-ingests skip the card cache write — changed rows still land', async () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(boardSnapshot([card('c1', [])]));
    flush();
    await settle();
    // The TTL discriminator (the tags test's): a skipped write leaves
    // the aged entry expired; a rewrite would freshen it.
    await __testAge('card:c1', 31 * 24 * 60 * 60 * 1000);
    store.ingestBoardSnapshot(boardSnapshot([card('c1', [])]));
    flush();
    await settle();
    expect(await cacheGet('card:c1')).toBeNull();

    // A CHANGED row write-throughs.
    store.ingestBoardSnapshot(boardSnapshot([{ ...card('c1', []), title: 'new' }]));
    flush();
    await settle();
    expect((await cacheGet<CardEntity>('card:c1'))?.title).toBe('new');
    dispose();
  });

  it('the card_tags link set rides the cache with the rows', async () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(boardSnapshot([card('c1', [{ id: 't1', name: 'urgent' }])]));
    flush();
    await settle();
    expect(await cacheGet<string[]>('card-tags:c1')).toEqual(['t1']);
    dispose();
  });

  it('member and team rows write through; removals delete what they supersede', async () => {
    const { store, dispose } = makeStore();
    store.writeMembers('ws1', [
      {
        user_id: 'u1',
        person_id: 'u1',
        role: 'admin',
        display_name: 'A',
        email: 'a@x.dev',
        avatar_url: null,
        created_at: '2026-01-01',
      },
    ]);
    store.writeTeams('ws1', [{ id: 'team1', name: 'Backend', description: 'api' }]);
    await settle();
    expect((await cacheGet<MemberEntity>('member:u1'))?.role).toBe('admin');
    expect((await cacheGet<TeamEntity>('team:team1'))?.name).toBe('Backend');
    // The workspace id indexes ride along — ids only.
    expect(await cacheGet<string[]>('ws-members:ws1')).toEqual(['u1']);
    expect(await cacheGet<string[]>('ws-teams:ws1')).toEqual(['team1']);

    store.removeMember('u1');
    store.removeTeam('team1');
    await settle();
    expect(await cacheGet('member:u1')).toBeNull();
    expect(await cacheGet('team:team1')).toBeNull();
    dispose();
  });

  it('a member patch write-throughs the merged row, not the partial input', async () => {
    const { store, dispose } = makeStore();
    store.writeMembers('ws1', [
      {
        user_id: 'u1',
        person_id: 'u1',
        role: 'member',
        display_name: 'A',
        email: 'a@x.dev',
        avatar_url: null,
        created_at: '2026-01-01',
      },
    ]);
    await settle();
    // The op path's single-field patch: the cached row keeps what the
    // patch did not carry (the partial-row merge's contract).
    store.writeMembers('ws1', [{ user_id: 'u1', role: 'admin' }]);
    await settle();
    const cached = await cacheGet<MemberEntity>('member:u1');
    expect(cached?.role).toBe('admin');
    expect(cached?.email).toBe('a@x.dev');
    dispose();
  });

  it('the team membership link set rides the cache with the team row', async () => {
    const { store, dispose } = makeStore();
    store.writeTeamMembers('team1', [
      { user_id: 'u1', role: 'admin' },
      { user_id: 'u2', role: 'member' },
    ]);
    await settle();
    expect(await cacheGet('team-members:team1')).toEqual([
      { team_id: 'team1', user_id: 'u1', role: 'admin' },
      { team_id: 'team1', user_id: 'u2', role: 'member' },
    ]);
    dispose();
  });
});

// ── cold paint: read-before-fetch from the per-entity cache (#135) ──────

describe('entity store — cold paint hydration', () => {
  afterEach(async () => {
    cacheClear();
    cacheSetUser('');
    setTelemetryRuntimeForTests(null);
    await settle();
  });

  /** The roster fixtures (the members describe's shape, with a tag so
   *  the vocabulary's hydration is exercised too). */
  const memberRow = (id: string, role: 'owner' | 'admin' | 'member', joinedAt: string) => ({
    user_id: id,
    person_id: id,
    role,
    display_name: id.toUpperCase(),
    email: `${id}@x.dev`,
    avatar_url: null,
    created_at: joinedAt,
  });
  const wsRoster = (): WorkspaceDetail => ({
    ...wsDetail([{ id: 't9', name: 'vocab', description: '' }]),
    members: [memberRow('u1', 'owner', '2026-01-02'), memberRow('u2', 'member', '2026-01-01')],
    teams: [
      {
        id: 'team1',
        name: 'Backend',
        description: 'api',
        members: [
          { user_id: 'u1', role: 'admin' },
          { user_id: 'u2', role: 'member' },
        ],
      },
    ],
    access: { 'b1:u2': 'view' },
    teamAccess: { b1: [{ teamId: 'team1', access: 'edit' }] },
  });

  it('a cold store fills from the cached board rows — rows, links, chips', async () => {
    const first = makeStore();
    first.store.ingestBoardSnapshot(boardSnapshot([card('c1', [{ id: 't1', name: 'urgent' }])]));
    flush();
    await settle();
    first.dispose();

    // A fresh store (a cold reload): the snapshot is still in flight,
    // the cache fills the store in the meantime.
    const second = makeStore();
    await second.store.hydrateBoardFromCache('b1');
    flush();
    expect(second.store.cardById('c1')?.title).toBe('c1');
    expect(second.store.cardsOfList('l1').map((c) => c.id)).toEqual(['c1']);
    expect(second.store.tagsOfCard('c1').map((t) => t.name)).toEqual(['urgent']);
    second.dispose();
  });

  it('hydration is bounded to the board it was asked for', async () => {
    const first = makeStore();
    first.store.ingestBoardSnapshot(boardSnapshot([card('c1', [])]));
    flush();
    await settle();
    first.dispose();

    const second = makeStore();
    await second.store.hydrateBoardFromCache('b-other');
    flush();
    expect(second.store.cardById('c1')).toBeUndefined();
    second.dispose();
  });

  it('a hydrated older read never regresses a fresher row the store holds', async () => {
    const { store, dispose } = makeStore();
    store.ingestBoardSnapshot(boardSnapshot([card('c1', [{ id: 't1', name: 'urgent' }])]));
    flush();
    // The store moved on: the op renamed the card and re-tagged it.
    store.writeBoardOp(
      { kind: 'update-card', cardId: 'c1', title: 'renamed', tags: [{ id: 't2', name: 'new' }] },
      'now',
    );
    flush();
    // The cache holds an OLDER read (written before those ops landed).
    await cachePut('card:c1', { ...card('c1', []), title: 'stale' });
    await cachePut('card-tags:c1', ['t0']);
    await settle();

    await store.hydrateBoardFromCache('b1');
    flush();
    expect(store.cardById('c1')?.title).toBe('renamed');
    expect(store.tagsOfCard('c1').map((t) => t.id)).toEqual(['t2']);
    dispose();
  });

  it('a hydrated row is guarded exactly like a locally-written one', async () => {
    const first = makeStore();
    first.store.ingestBoardSnapshot(boardSnapshot([card('c1', [])]));
    flush();
    await settle();
    first.dispose();

    const second = makeStore();
    await second.store.hydrateBoardFromCache('b1');
    flush();
    // A snapshot lands mid-flight whose read predates an in-flight write:
    // the hydrated row keeps its value, like any local row (#243).
    second.store.ingestBoardSnapshot(
      boardSnapshot([{ ...card('c1', []), title: 'from-server' }]),
      new Set([cardGuard('c1')]),
    );
    flush();
    expect(second.store.cardById('c1')?.title).toBe('c1');
    // Released, the durable state lands.
    second.store.ingestBoardSnapshot(boardSnapshot([{ ...card('c1', []), title: 'from-server' }]));
    flush();
    expect(second.store.cardById('c1')?.title).toBe('from-server');
    second.dispose();
  });

  it('the workspace roster fills from the cached rows and link sets', async () => {
    const first = makeStore();
    first.store.ingestWorkspaceDetail(wsRoster());
    flush();
    await settle();
    first.dispose();

    const second = makeStore();
    await second.store.hydrateWorkspaceFromCache('ws1');
    flush();
    expect(second.store.membersOfWorkspace('ws1').map((m) => m.user_id)).toEqual(['u2', 'u1']);
    expect(second.store.teamsOfWorkspace('ws1').map((t) => t.name)).toEqual(['Backend']);
    expect(second.store.teamMembersOf('team1').map((l) => l.user_id)).toEqual(['u1', 'u2']);
    second.dispose();
  });

  it('a cached older roster row never regresses a fresher one', async () => {
    const { store, dispose } = makeStore();
    store.ingestWorkspaceDetail(wsRoster());
    flush();
    // The op path patched the role; the cache's row predates it.
    store.writeMembers('ws1', [{ user_id: 'u2', role: 'admin' }]);
    flush();
    await cachePut('member:u2', { ...memberRow('u2', 'member', '2026-01-01') });
    await settle();

    await store.hydrateWorkspaceFromCache('ws1');
    flush();
    expect(store.memberById('u2')?.role).toBe('admin');
    dispose();
  });

  it('hydration after a snapshot ingested is a no-op — the store is authoritative', async () => {
    const first = makeStore();
    first.store.ingestWorkspaceDetail(wsRoster());
    flush();
    await settle();
    first.dispose();

    const second = makeStore();
    // The detail lands FIRST (a cached snapshot emission, a fast
    // revalidate) — the rebuild prunes u2 (they left). The hydration
    // fired before it must not resurrect them: its fill checks the
    // latch the ingest set, and never runs.
    second.store.ingestWorkspaceDetail({
      ...wsRoster(),
      members: [memberRow('u1', 'owner', '2026-01-02')],
    });
    flush();
    await second.store.hydrateWorkspaceFromCache('ws1');
    flush();
    expect(second.store.membersOfWorkspace('ws1').map((m) => m.user_id)).toEqual(['u1']);
    second.dispose();
  });

  it('a hydration racing the snapshot lands before it or not at all — never after', async () => {
    const first = makeStore();
    first.store.ingestWorkspaceDetail(wsRoster());
    flush();
    await settle();
    first.dispose();

    const second = makeStore();
    // Fire the hydration and ingest the pruning detail in the same tick:
    // the cache reads settle AFTER the ingest, so the fill that would
    // re-add u2 from the rows it read runs against a LATCHED scope —
    // the latch (set by the ingest) stops it.
    const hydration = second.store.hydrateWorkspaceFromCache('ws1');
    second.store.ingestWorkspaceDetail({
      ...wsRoster(),
      members: [memberRow('u1', 'owner', '2026-01-02')],
    });
    flush();
    await hydration;
    flush();
    expect(second.store.membersOfWorkspace('ws1').map((m) => m.user_id)).toEqual(['u1']);
    second.dispose();
  });
});
