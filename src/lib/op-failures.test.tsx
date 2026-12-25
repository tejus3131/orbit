// #121's acceptance, pinned:
//  (1) every op kind in board-ops.ts and workspace-ops.ts has a
//      describe() — a new kind without one fails these tests;
//  (2) fault injection: each op kind's failure carries its specific
//      summary and a working Retry;
//  (3) the tray persists when the route dies (stale) and clears on
//      success.
import { describe, expect, it } from 'vitest';
import { createRoot, createSignal, flush, Show } from 'solid-js';

import {
  applyBoardOp,
  DESCRIBE_BOARD_OP,
  describeBoardOp,
  echoBoardOp,
  guardsFor,
  OPS_KNOWN,
  tempIdsFor,
  type BoardOpPayload,
} from './board-ops';
import {
  DESCRIBE_WS_OP,
  describeWorkspaceOp,
  WS_OPS_KNOWN,
  type WorkspaceOpPayload,
} from './workspace-ops';
import { OrbitError } from './errors/catalogue';
import { createBoardEngine } from './sync';
import type { BoardSnapshot } from './boards';
import type { CardView } from './boards';
import {
  OpFailuresProvider,
  opReason,
  useOpFailures,
  type OpFailure,
  type OpFailuresApi,
} from './op-failures';
import { render } from '@solidjs/testing-library';

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
};

// ── fixtures: one board with a numbered card, three lists ─────────────────

const base = (): BoardSnapshot => ({
  board: {
    id: 'b1',
    name: 'Roadmap',
    created_by: 'u1',
    workspace_id: '',
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: [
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
    {
      id: 'l2',
      board_id: 'b1',
      name: 'Doing',
      position: 2,
      created_at: '',
      client_op: null,
      description: '',
      deleted_at: null,
      deleted_by: null,
      column_id: 'col',
      resolves_cards: false,
    },
  ],
  cards: [
    {
      id: 'c1',
      board_id: 'b1',
      list_id: 'l1',
      title: 'Fix login',
      description: '',
      position: 1,
      created_by: 'u1',
      created_at: '',
      updated_at: '',
      client_op: null,
      number: 12,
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
    } satisfies CardView,
  ],
  revision: 1,
  myAccess: 'edit',
  denied: false,
});

/** One payload per board op kind — the fault-injection loop's inputs. */
const BOARD_SAMPLES: Record<BoardOpPayload['kind'], BoardOpPayload> = {
  'create-card': {
    kind: 'create-card',
    tempId: 't1',
    listId: 'l1',
    title: 'Fix sign-in',
    position: 2,
    clientOp: 'co-1',
  },
  'move-card': { kind: 'move-card', cardId: 'c1', listId: 'l2', position: 1 },
  'update-card': { kind: 'update-card', cardId: 'c1', title: 'Fix sign-in' },
  'mark-card': { kind: 'mark-card', cardId: 'c1', change: { release: true } },
  'resolve-card': {
    kind: 'resolve-card',
    cardId: 'c1',
    resolved: true,
    at: '2026-12-04T00:00:00Z',
    by: 'u1',
  },
  'delete-card': { kind: 'delete-card', cardId: 'c1' },
  'comment-created': {
    kind: 'comment-created',
    tempId: 't2',
    cardId: 'c1',
    body: 'looks fixed',
    author: 'Tejus',
    authorId: 'u1',
    avatarUrl: null,
    createdAt: '2026-12-04T00:00:00Z',
    clientOp: 'co-2',
    countBefore: 0,
  },
  'create-list': {
    kind: 'create-list',
    tempId: 't3',
    name: 'Review',
    position: 3,
    clientOp: 'co-3',
  },
  'move-list': { kind: 'move-list', listId: 'l2', place: 'out', columnId: 'c9' },
  'update-list': { kind: 'update-list', listId: 'l2', name: 'In progress' },
  'delete-list': { kind: 'delete-list', listId: 'l2' },
  'update-board': { kind: 'update-board', name: 'Roadmap 2027' },
};

/** One payload per workspace op kind. */
const WS_SAMPLES: Record<WorkspaceOpPayload['kind'], WorkspaceOpPayload> = {
  'invite-created': {
    kind: 'invite-created',
    id: 'i1',
    role: 'member',
    createdAt: '',
    expiresAt: '',
  },
  'invite-revoked': { kind: 'invite-revoked', inviteId: 'i1' },
  'member-joined': {
    kind: 'member-joined',
    userId: 'u2',
    role: 'member',
    displayName: 'Priya',
    avatarUrl: null,
  },
  'member-role': { kind: 'member-role', userId: 'u2', role: 'admin' },
  'member-removed': { kind: 'member-removed', userId: 'u2' },
  'member-renamed': { kind: 'member-renamed', userId: 'u2', displayName: 'Priya P' },
  'access-changed': { kind: 'access-changed', boardId: 'b1', userId: 'u2', access: 'edit' },
  'board-created': {
    kind: 'board-created',
    board: {
      id: 'b2',
      name: 'Design',
      created_by: 'u1',
      workspace_id: 'w1',
      created_at: '',
      updated_at: '',
      client_op: 'co-4',
      access_delegation: false,
      retired_at: null,
      retired_by: null,
      description: '',
    },
  },
  'board-deleted': { kind: 'board-deleted', boardId: 'b2' },
  'board-retired': { kind: 'board-retired', boardId: 'b2', name: 'Design' },
  'board-revived': { kind: 'board-revived', boardId: 'b2', name: 'Design' },
  'team-created': { kind: 'team-created', teamId: 't1', name: 'Core', description: '' },
  'team-deleted': { kind: 'team-deleted', teamId: 't1' },
  'team-member': { kind: 'team-member', teamId: 't1', userId: 'u2', role: 'admin' },
  'team-access': { kind: 'team-access', boardId: 'b1', teamId: 't1', access: 'edit' },
  'ws-policy-changed': { kind: 'ws-policy-changed', boardCreation: 'everyone' },
  'tag-changed': {
    kind: 'tag-changed',
    tagId: 't1',
    workspaceId: 'ws1',
    name: 'beta',
    description: 'renamed',
  },
};

const WS_CTX = {
  memberName: (userId: string) => (userId === 'u2' ? 'Priya' : null),
  inviteEmail: (inviteId: string) => (inviteId === 'i1' ? 'priya@example.com' : null),
  boardName: (boardId: string) => (boardId === 'b2' ? 'Design' : null),
  teamName: (teamId: string) => (teamId === 't1' ? 'Core' : null),
};

// ── (1) describe coverage: a new kind without a describer fails here ────────

describe('op describe coverage (#121)', () => {
  it('every board op kind has a describer — a new kind without one fails', () => {
    for (const kind of OPS_KNOWN) {
      expect(
        Object.prototype.hasOwnProperty.call(DESCRIBE_BOARD_OP, kind),
        `board op kind ${kind} has no describe()`,
      ).toBe(true);
    }
    for (const kind of Object.keys(BOARD_SAMPLES) as BoardOpPayload['kind'][]) {
      expect(OPS_KNOWN.has(kind), `sample ${kind} is not a known op`).toBe(true);
    }
  });

  it('every workspace op kind has a describer — a new kind without one fails', () => {
    for (const kind of WS_OPS_KNOWN) {
      expect(
        Object.prototype.hasOwnProperty.call(DESCRIBE_WS_OP, kind),
        `workspace op kind ${kind} has no describe()`,
      ).toBe(true);
    }
  });

  it('each board describer returns specific, non-empty copy', () => {
    const view = base();
    for (const kind of Object.keys(BOARD_SAMPLES) as BoardOpPayload['kind'][]) {
      const summary = describeBoardOp(BOARD_SAMPLES[kind], view);
      expect(summary.length, `${kind} describes something`).toBeGreaterThan(0);
      // Specificity: the rename names both halves — the card's number
      // and both titles (the card's example).
      if (kind === 'update-card') {
        expect(summary).toBe('rename card #12 “Fix login” → “Fix sign-in”');
      }
    }
  });

  it('each workspace describer returns specific, non-empty copy', () => {
    for (const kind of Object.keys(WS_SAMPLES) as WorkspaceOpPayload['kind'][]) {
      const summary = describeWorkspaceOp(WS_SAMPLES[kind], WS_CTX);
      expect(summary.length, `${kind} describes something`).toBeGreaterThan(0);
      if (kind === 'member-role') {
        expect(summary).toBe('change Priya’s role to admin');
      }
    }
  });
});

// ── (2) fault injection: each op kind fails with its summary + Retry works ─

describe('fault injection per board op kind (#121)', () => {
  const kinds = Object.keys(BOARD_SAMPLES) as BoardOpPayload['kind'][];
  for (const kind of kinds) {
    it(`${kind}: failure shows the specific summary, retry lands`, async () => {
      const initial = base();
      const queue: BoardSnapshot[] = [];
      let wake: (() => void) | undefined;
      let failNext = true;
      const push = (next: BoardSnapshot) => {
        queue.push(next);
        if (wake) {
          const w = wake;
          wake = undefined;
          w();
        }
      };
      async function* fakeStream(): AsyncGenerator<BoardSnapshot> {
        let current = initial;
        while (true) {
          yield current;
          if (queue.length === 0) {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            wake = undefined;
          }
          current = queue.shift() ?? current;
        }
      }
      let engine!: ReturnType<typeof createBoardEngine>;
      const dispose = createRoot((d) => {
        engine = createBoardEngine(fakeStream, () => 'b1', {
          board: initial.board,
          lists: [],
          cards: [],
          revision: 0,
          myAccess: null,
          denied: false,
        });
        return d;
      });
      await settle();

      const payload = BOARD_SAMPLES[kind];
      engine.mutate({
        kind: payload.kind,
        // The registry's guards and temp ids, exactly like the route's
        // runOp — the retirement pass keys on them (an op with no
        // entities can never retire).
        guards: guardsFor(payload),
        tempIds: tempIdsFor(payload),
        // The describe closure reads the ENGINE's live view: the engine
        // must evaluate it at ENQUEUE, before the local apply — after
        // the apply a rename would name its new title as both halves and
        // the exact-string assertion below fails.
        describe: () => describeBoardOp(payload, engine.view()),
        apply: (draft) => applyBoardOp(draft, payload, '2026-12-04T00:00:00Z'),
        send: () =>
          failNext
            ? Promise.reject(new OrbitError('PRECONDITION', 'the board is locked'))
            : Promise.resolve(),
        echo: (durable) => echoBoardOp(durable, payload),
      });
      await settle();

      const failed = engine.failed();
      expect(failed).toHaveLength(1);
      // The failure names what didn't happen — the enqueue-time summary.
      expect(failed[0]!.summary).toBe(describeBoardOp(payload, base()));
      expect(failed[0]!.summary!.length).toBeGreaterThan(0);
      // The reason is the catalogue's text, and the code traveled.
      expect(failed[0]!.code).toBe('PRECONDITION');
      expect(opReason(failed[0]!)).toBe('the board is locked');

      // Retry: the same op re-sends, and the echo retires it — Retry works.
      failNext = false;
      engine.retry(failed[0]!.id);
      await settle();
      const echo = base();
      applyBoardOp(echo, payload, '2026-12-04T00:00:00Z');
      push(echo);
      await settle();
      expect(engine.failed()).toHaveLength(0);
      expect(engine.ops()).toHaveLength(0);
      dispose();
    });
  }
});

// ── (3) the tray: persists across route death, clears on success ───────────

describe('the failures tray (#121)', () => {
  it('lists a failure, clears it when the retry lands, and never shows raw DB text', async () => {
    const initial = base();
    let api!: OpFailuresApi;
    let engine!: ReturnType<typeof createBoardEngine>;
    let failNext = true;
    const utils = render(() => (
      <OpFailuresProvider>
        <TrayProbe
          onReady={(a, e) => {
            api = a;
            engine = e;
          }}
          initial={initial}
          failSend={() => failNext}
        />
      </OpFailuresProvider>
    ));
    await settle();

    engine.mutate({
      kind: 'update-card',
      guards: ['card:c1'],
      describe: () => describeBoardOp(BOARD_SAMPLES['update-card'], base()),
      apply: (draft) => {
        const card = draft.cards.find((c) => c.id === 'c1');
        if (card) card.title = 'Fix sign-in';
      },
      send: () =>
        failNext ? Promise.reject(new Error('relation "cards" does not exist')) : Promise.resolve(),
      echo: (durable) => durable.cards.some((c) => c.id === 'c1' && c.title === 'Fix sign-in'),
    });
    await settle();

    expect(api.list()).toHaveLength(1);
    const entry: OpFailure = api.list()[0]!;
    expect(entry.summary).toBe('rename card #12 “Fix login” → “Fix sign-in”');
    // No code → generic reason; the raw DB text never reaches the tray.
    expect(entry.reason).not.toContain('relation');
    expect(entry.stale).toBe(false);

    // Retry re-enters flight — the tray drops the entry; a retry that
    // lands is the last this failure is ever heard from.
    failNext = false;
    api.retry(entry.id);
    await settle();
    expect(api.list()).toHaveLength(0);
    utils.unmount();
  });

  it('a session refusal says so and never offers a dead-end Retry (#251)', async () => {
    const initial = base();
    let api!: OpFailuresApi;
    let engine!: ReturnType<typeof createBoardEngine>;
    const utils = render(() => (
      <OpFailuresProvider>
        <TrayProbe
          onReady={(a, e) => {
            api = a;
            engine = e;
          }}
          initial={initial}
          failSend={() => false}
        />
      </OpFailuresProvider>
    ));
    await settle();

    // The wire shape of a refused session (#251): the server function
    // answers with a 500 around the safe-marked error, and only its
    // properties survive the round-trip — name, code, message.
    engine.mutate({
      kind: 'update-card',
      guards: ['card:c1'],
      describe: () => describeBoardOp(BOARD_SAMPLES['update-card'], base()),
      apply: (draft) => {
        const card = draft.cards.find((c) => c.id === 'c1');
        if (card) card.title = 'Renamed while away';
      },
      send: () =>
        Promise.reject({
          name: 'AuthRequiredError',
          code: 'AUTH_REQUIRED',
          message: 'Sign in first',
          status: 401,
        }),
      echo: (durable) =>
        durable.cards.some((c) => c.id === 'c1' && c.title === 'Renamed while away'),
    });
    await settle();

    expect(api.list()).toHaveLength(1);
    const refused: OpFailure = api.list()[0]!;
    // The tray tells the user to sign in — not generic failure copy over
    // a change that is safely waiting for the round trip — and the
    // entry carries the way out: the tray's Sign in action (#251).
    expect(refused.reason).toBe('Sign in first — the change will save when you’re back');
    expect(refused.signIn).toBe(true);
    expect(refused.kept).toBe(true);
    // And no Retry: a re-send cannot succeed while signed out. The kept
    // record re-sends itself once the ceremony returns.
    expect(refused.retryable).toBe(false);
    utils.unmount();
  });

  it('an online-only engine’s refusal tells the truth: it was not saved (#251)', async () => {
    const initial = base();
    let api!: OpFailuresApi;
    let engine!: ReturnType<typeof createBoardEngine>;
    const utils = render(() => (
      <OpFailuresProvider>
        <TrayProbe
          onReady={(a, e) => {
            api = a;
            engine = e;
          }}
          initial={initial}
          failSend={() => false}
          kept={false}
        />
      </OpFailuresProvider>
    ));
    await settle();

    // The same wire-shaped refusal, through an engine whose ops are
    // NEVER queued (the settings drawer's grants, the members page —
    // ADR-0022 keeps security-state ops out of the outbox): nothing
    // waits, so promising "it will save when you're back" would be a
    // lie the user could act on (close the tab, trust the queue).
    engine.mutate({
      kind: 'update-card',
      guards: ['card:c1'],
      describe: () => describeBoardOp(BOARD_SAMPLES['update-card'], base()),
      apply: (draft) => {
        const card = draft.cards.find((c) => c.id === 'c1');
        if (card) card.title = 'Renamed while away';
      },
      send: () =>
        Promise.reject({
          name: 'AuthRequiredError',
          code: 'AUTH_REQUIRED',
          message: 'Sign in first',
          status: 401,
        }),
      echo: (durable) =>
        durable.cards.some((c) => c.id === 'c1' && c.title === 'Renamed while away'),
    });
    await settle();

    expect(api.list()).toHaveLength(1);
    const refused: OpFailure = api.list()[0]!;
    expect(refused.reason).toBe('Sign in first — the change was not saved');
    expect(refused.kept).toBe(false);
    // Sign in is still the way out — the retry is still dead.
    expect(refused.signIn).toBe(true);
    expect(refused.retryable).toBe(false);
    utils.unmount();
  });

  it('the panel’s open state is shared API state — the sync chip opens the tray (#146)', async () => {
    let api!: OpFailuresApi;
    const utils = render(() => (
      <OpFailuresProvider>
        <TrayProbe onReady={(a) => (api = a)} initial={base()} failSend={() => false} />
      </OpFailuresProvider>
    ));
    await settle();
    expect(api.panelOpen()).toBe(false);
    // Reads lag writes — flush between each flip, as on a frame.
    api.open();
    flush();
    expect(api.panelOpen()).toBe(true);
    api.close();
    flush();
    expect(api.panelOpen()).toBe(false);
    // A cleared tray (the signed-in user changed) closes its panel too.
    api.open();
    flush();
    api.clear();
    flush();
    expect(api.panelOpen()).toBe(false);
    utils.unmount();
  });

  it('survives navigation: entries go stale when the route unmounts, and stay until dismissed', async () => {
    const initial = base();
    let api!: OpFailuresApi;
    let engine!: ReturnType<typeof createBoardEngine>;
    // The route lives inside a Show branch of the app root: flipping
    // the signal is the route unmounting while the tray's owner — the
    // provider — lives on.
    const [routeAlive, setRouteAlive] = createSignal(true);
    const utils = render(() => (
      <OpFailuresProvider>
        <Show when={routeAlive()}>
          <TrayProbe
            onReady={(a, e) => ((api = a), (engine = e))}
            initial={initial}
            failSend={() => true}
          />
        </Show>
      </OpFailuresProvider>
    ));
    await settle();

    engine.mutate({
      kind: 'update-board',
      guards: ['board'],
      describe: () => describeBoardOp({ kind: 'update-board', name: 'Roadmap 2027' }, base()),
      apply: (draft) => {
        draft.board = { ...draft.board, name: 'Roadmap 2027' };
      },
      send: () => Promise.reject(new OrbitError('READ_ONLY', 'you only have VIEW access')),
      echo: (durable) => durable.board.name === 'Roadmap 2027',
    });
    await settle();
    expect(api.list()).toHaveLength(1);
    const id = api.list()[0]!.id;

    // Navigate away: the route's owner dies, the entry stays — stale.
    setRouteAlive(false);
    await settle();
    expect(api.list()).toHaveLength(1);
    expect(api.list()[0]!.stale).toBe(true);

    // A stale entry dismisses (clears the line); retry has nothing left.
    api.dismiss(id);
    await settle();
    expect(api.list()).toHaveLength(0);
    utils.unmount();
  });
});

describe('the failures tray across users (#121)', () => {
  it('forgets every line when cleared, as on a change of signed-in user', async () => {
    let api!: OpFailuresApi;
    let engine!: ReturnType<typeof createBoardEngine>;
    const utils = render(() => (
      <OpFailuresProvider>
        <TrayProbe
          onReady={(a, e) => ((api = a), (engine = e))}
          initial={base()}
          failSend={() => true}
        />
      </OpFailuresProvider>
    ));
    await settle();

    engine.mutate({
      kind: 'update-board',
      guards: ['board'],
      describe: () => 'rename board “Roadmap”',
      apply: (draft) => {
        draft.board = { ...draft.board, name: 'Roadmap 2027' };
      },
      send: () => Promise.reject(new OrbitError('READ_ONLY', 'you only have VIEW access')),
      echo: (durable) => durable.board.name === 'Roadmap 2027',
    });
    await settle();
    expect(api.list()).toHaveLength(1);

    api.clear();
    await settle();
    expect(api.list()).toHaveLength(0);
    utils.unmount();
  });
});

/** A fake route: creates an engine and wires it into the tray, the way
 * the real routes do (the probe's disposal is the route unmounting). */
function TrayProbe(props: {
  onReady: (api: OpFailuresApi, engine: ReturnType<typeof createBoardEngine>) => void;
  initial: BoardSnapshot;
  failSend: () => boolean;
  /** The engine's writes' fate on a session refusal (#251). */
  kept?: boolean;
}) {
  const api = useOpFailures();
  const engine = createBoardEngine(
    async function* stream() {
      // One durable snapshot, then parked forever — these tests never
      // advance the durable state (the tray drops the entry when the
      // retry re-enters flight), and a busy stream would spin the
      // engine's merge loop without ever yielding to the macrotask
      // queue, hanging the test.
      yield props.initial;
      await new Promise<never>(() => {});
    } as never,
    () => 'b1',
    props.initial,
  );
  api.track(engine, 'this board', { kept: props.kept ?? true });
  props.onReady(api, engine);
  return null;
}
