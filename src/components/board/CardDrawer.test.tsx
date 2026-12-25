// The drawer's re-arm discipline (#244): the board fold lands a FRESH
// IDENTITY for the same card row on every write (#243 — a teammate's tag
// rename included), but that churn must not re-arm the drawer's per-card
// machinery. The comments/timeline slices' engine keys and the mark-seen
// POST may react only to a REAL id change (a card switch, the
// provisional→durable swap) — the id rides a memo whose === holds it
// stable. A plain accessor off the card-OBJECT memo re-armed all three
// on every card write: Solid 2's split effects never compare values, and
// the engine's stream memo re-runs on any tracked read, so each re-arm
// was a cold page fetch (getCardComments/getCardEvents) or a re-POST
// (markCardNotificationsSeen) — the J6 journey's red.
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { flush } from 'solid-js';
import { useSearchParams } from '@solidjs/router';
import { fireEvent, render } from '@solidjs/testing-library';

// The shared board channel, hoisted so the mocked boards module can point
// boardSeed at it. Every boardSeed(id) call is a new SUBSCRIBER on
// one wire (the board-slices test's shape); push delivers one composite
// to every live subscriber — the realtime digest's shape.
const topic = vi.hoisted(() => {
  const parked: Array<(result: IteratorResult<unknown>) => void> = [];
  return {
    stream: (): AsyncIterable<unknown> => ({
      [Symbol.asyncIterator]: () => ({
        next: () =>
          new Promise((resolve) => {
            parked.push(resolve);
          }),
        return: () => Promise.resolve({ done: true, value: undefined }),
      }),
    }),
    push: (value: unknown) => {
      for (const waiter of parked.splice(0)) waiter({ done: false, value });
    },
  };
});

// The card tab lives in the address: a one-value stand-in for it.
vi.mock('@solidjs/router', async () => {
  const { createSignal } = await import('solid-js');
  const [tab, setTab] = createSignal<string | undefined>(undefined, { ownedWrite: true });
  const params = {
    get tab() {
      return tab();
    },
  };
  return {
    useNavigate: () => () => {},
    useSearchParams: () => [params, (next: { tab?: string }) => setTab(next.tab)],
  };
});

// The topic arm (card #290; #296 removed its flag) picks the v2 hub in the
// browser and the boardSeed handle only under the server render. This
// file pins the slices' re-arm discipline over the shared v1-shaped
// subscriber wire, so the arm is held on that handle — the slices are
// topic-agnostic (board-slices.ts), the discipline under test is theirs.
vi.mock('../../lib/rt/topic-arm', () => ({
  boardTopicArm: async (id: string, v1: (boardId: string) => AsyncIterable<unknown>) => v1(id),
}));

vi.mock('../../lib/boards', () => ({
  boardSeed: Object.assign(
    vi.fn(() => topic.stream()),
    { status: () => 'connected' },
  ),
  getCardComments: vi.fn(async () => []),
  getCardEvents: vi.fn(async () => []),
  getBoardChatPage: vi.fn(async () => []),
  addComment: vi.fn(),
  editComment: vi.fn(),
  deleteComment: vi.fn(),
  findOrCreateTag: vi.fn(),
  chatSeq: (row: { seq?: number | null }) => row.seq ?? Number.MAX_SAFE_INTEGER,
}));

vi.mock('../../lib/notifications', () => ({
  markCardNotificationsSeen: vi.fn(async () => {}),
}));

import { createSignal } from 'solid-js';
import { createStore } from 'solid-js';

import { CardDrawer } from './CardDrawer';
import { loadDraft, saveDraft } from '../../lib/draft-store';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import { getCardComments, getCardEvents } from '../../lib/boards';
import { markCardNotificationsSeen } from '../../lib/notifications';
import type {
  BoardTopicSnapshot,
  BoardSnapshot,
  CardEventRow,
  CardView,
  CommentRow,
} from '../../lib/boards';

// ── fixtures ──────────────────────────────────────────────────────────────

const card = (id: string, over: Partial<CardView> = {}): CardView => ({
  id,
  board_id: 'b1',
  list_id: 'l1',
  title: `Card ${id}`,
  description: '',
  position: 1,
  created_by: 'u1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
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
  ...over,
});

const comment = (id: string, body: string): CommentRow =>
  ({
    id,
    body,
    created_at: '2026-01-02T00:00:00Z',
    edited_at: null,
    deleted_at: null,
    deleted_by: null,
    column_id: 'col',
    resolves_cards: false,
    deleted_as: null,
    deleted_as_team_id: null,
    seq: 1,
    client_op: null,
    agent: false,
    author_id: 'u2',
    avatar_url: null,
    author: 'Someone',
  }) as CommentRow;

const composite = (over: {
  newEvents?: (CardEventRow & { card_id: string })[];
  commentPages?: Record<string, CommentRow[]>;
}): BoardTopicSnapshot =>
  ({
    board: { id: 'b1' },
    lists: [],
    cards: [],
    revision: 0,
    myAccess: 'edit',
    denied: false,
    chat: [],
    commentPages: over.commentPages ?? {},
    newEvents: over.newEvents ?? [],
  }) as unknown as BoardTopicSnapshot;

/** Flush Solid's write queue and let the engines' async pulls land. */
const settle = async (ms = 25) => {
  flush();
  await new Promise((resolve) => setTimeout(resolve, ms));
  flush();
};

const mounted: Array<() => void> = [];
afterEach(() => {
  while (mounted.length) mounted.pop()?.();
  vi.clearAllMocks();
});

beforeEach(() => {
  useSearchParams()[1]({ tab: undefined });
  flush();
});

describe('CardDrawer re-arm discipline (#244)', () => {
  it('a same-id identity churn re-arms nothing; real changes still land', async () => {
    vi.mocked(getCardComments).mockImplementation(async () => [comment('c1-old', 'first comment')]);

    // The store the route's board engine writes (fresh identities per fold).
    const [cards, setCards] = createStore<{ list: CardView[] }>({
      list: [card('c1'), card('c2')],
    });
    const [openId, setOpenId] = createSignal('c1');

    const utils = render(() => (
      <EntityContext value={createEntityStore()}>
        <CardDrawer
          cardId={openId()}
          boardId="b1"
          clientOp={null}
          cards={cards.list}
          members={[]}
          workspaceId="ws1"
          workspaceTags={[]}
          crossCards={[]}
          canEdit={false}
          boardName="Board"
          accessDelegation={false}
          isWsAdmin={false}
          myWsRole={null}
          myTeamAdmin={null}
          onAccessGranted={() => {}}
          onTeamAccessGranted={() => {}}
          myId="u1"
          myAvatar={null}
          teams={[]}
          myName="Me"
          onClose={() => {}}
          onResolve={() => {}}
          onUpdate={() => {}}
          onPostComment={() => {}}
          onCommentFail={() => {}}
          onCommentArrived={() => () => {}}
          onOpenCardRef={() => {}}
          onHover={() => {}}
          onOpenCrossCard={() => {}}
          lists={[]}
          onMark={() => {}}
          onMove={() => {}}
          onOpenTag={() => {}}
        />
      </EntityContext>
    ));
    mounted.push(() => utils.unmount());

    // Cold open: one comments page, one mark-seen POST. The details tab is
    // the default, so the timeline engine idles until Activity opens.
    await settle();
    expect(getCardComments).toHaveBeenCalledTimes(1);
    expect(getCardComments).toHaveBeenCalledWith('c1', null);
    expect(markCardNotificationsSeen).toHaveBeenCalledTimes(1);
    expect(markCardNotificationsSeen).toHaveBeenCalledWith('c1');
    expect(getCardEvents).not.toHaveBeenCalled();
    utils.getByRole('tab', { name: /Comments/ }).click();
    await settle();
    expect(utils.getByText('first comment')).toBeInTheDocument();

    // The timeline rides the activity tab: opening it is a REAL key
    // change ('' → id), so it fetches its cold page once.
    utils.getByRole('tab', { name: 'Activity' }).click();
    await settle();
    expect(getCardEvents).toHaveBeenCalledTimes(1);
    expect(getCardEvents).toHaveBeenCalledWith('c1');

    // ── the regression: a cards-store write that lands a FRESH IDENTITY
    // for the SAME card (the fold's shape on a teammate's tag rename)
    // re-arms NOTHING — no comment page, no timeline page, no POST.
    setCards((draft) => {
      draft.list[0] = card('c1', { tags: [{ id: 't1', name: 'renamed' }] });
    });
    await settle();

    expect(getCardComments, 'comments slice re-subscribed on identity churn').toHaveBeenCalledTimes(
      1,
    );
    expect(getCardEvents, 'timeline slice re-subscribed on identity churn').toHaveBeenCalledTimes(
      1,
    );
    expect(
      markCardNotificationsSeen,
      'mark-seen re-POSTed on identity churn',
    ).toHaveBeenCalledTimes(1);

    // ── genuine change: the still-open subscriptions deliver the digest.
    // A new comment lands live (the digest page replaces — no re-fetch),
    // and the card's new event appends to the open timeline.
    topic.push(
      composite({
        commentPages: { c1: [comment('c1-old', 'first comment'), comment('c1-new', 'live one')] },
        newEvents: [
          {
            id: 99,
            kind: 'created',
            detail: {},
            actor_id: null,
            card_id: 'c1',
            created_at: '2026-01-02T00:00:00Z',
            agent: false,
          },
        ],
      }),
    );
    await settle();
    // The timeline row shows on the open settings tab…
    expect(utils.getByText('created this card')).toBeInTheDocument();
    // …and the new comment on the chat tab (still no re-fetch anywhere).
    utils.getByRole('tab', { name: /Comments/ }).click();
    await settle();
    expect(utils.getByText('live one')).toBeInTheDocument();
    expect(utils.getByText('first comment')).toBeInTheDocument();
    expect(getCardComments).toHaveBeenCalledTimes(1);
    expect(getCardEvents).toHaveBeenCalledTimes(1);

    // ── switching cards IS a real id change: everything re-arms for c2.
    setOpenId('c2');
    await settle();
    expect(getCardComments).toHaveBeenCalledTimes(2);
    expect(markCardNotificationsSeen).toHaveBeenCalledTimes(2);
    expect(getCardComments).toHaveBeenLastCalledWith('c2', null);
    expect(markCardNotificationsSeen).toHaveBeenLastCalledWith('c2');
    // The timeline re-arms too — when its tab rides along again.
    utils.getByRole('tab', { name: 'Activity' }).click();
    await settle();
    expect(getCardEvents).toHaveBeenCalledTimes(2);
    expect(getCardEvents).toHaveBeenLastCalledWith('c2');
  });

  it('has what I typed on the right, and what my agent wrote on the left', async () => {
    vi.mocked(getCardComments).mockResolvedValue([
      { ...comment('typed', 'typed.'), author_id: 'u1' },
      { ...comment('agent', 'by my agent.'), author_id: 'u1', agent: true },
      { ...comment('panel', 'in a panel.'), author_id: 'u1', connection_name: 'Claude' },
    ]);
    const utils = render(() => (
      <EntityContext value={createEntityStore()}>
        <CardDrawer
          cardId={'c9'}
          boardId="b1"
          clientOp={null}
          cards={[card('c9')]}
          members={[]}
          workspaceId="ws1"
          workspaceTags={[]}
          crossCards={[]}
          canEdit={false}
          boardName="Board"
          accessDelegation={false}
          isWsAdmin={false}
          myWsRole={null}
          myTeamAdmin={null}
          onAccessGranted={() => {}}
          onTeamAccessGranted={() => {}}
          myId="u1"
          myAvatar={null}
          teams={[]}
          myName="Me"
          onClose={() => {}}
          onResolve={() => {}}
          onUpdate={() => {}}
          onPostComment={() => {}}
          onCommentFail={() => {}}
          onCommentArrived={() => () => {}}
          onOpenCardRef={() => {}}
          onHover={() => {}}
          onOpenCrossCard={() => {}}
          lists={[]}
          onMark={() => {}}
          onMove={() => {}}
          onOpenTag={() => {}}
        />
      </EntityContext>
    ));
    await settle();
    utils.getByRole('tab', { name: /Comments/ }).click();
    await settle();
    const side = (id: string) =>
      utils.container.ownerDocument
        .querySelector(`[data-comment-id="${id}"]`)!
        .classList.contains('flex-row-reverse');
    expect([side('typed'), side('agent'), side('panel')]).toEqual([true, false, true]);
    expect(utils.getByText('You, in Claude')).toBeInTheDocument();
    expect(utils.getByText('Your agent')).toBeInTheDocument();
    utils.unmount();
  });

  it('offers earlier comments only when there are some, and shows all of them', async () => {
    const said = (seq: number) => ({ ...comment(`m${seq}`, `said ${seq}.`), seq });
    const all = Array.from({ length: 40 }, (_, i) => said(i + 1));
    let count = 40;
    vi.mocked(getCardComments).mockImplementation(async (_id, _op, before, limit = 30) =>
      all
        .slice(0, count)
        .filter((row) => !before || row.seq! < before)
        .slice(-limit),
    );
    const open = async () => {
      const utils = render(() => (
        <EntityContext value={createEntityStore()}>
          <CardDrawer
            cardId={'c1'}
            boardId="b1"
            clientOp={null}
            cards={[card('c1')]}
            members={[]}
            workspaceId="ws1"
            workspaceTags={[]}
            crossCards={[]}
            canEdit={false}
            boardName="Board"
            accessDelegation={false}
            isWsAdmin={false}
            myWsRole={null}
            myTeamAdmin={null}
            onAccessGranted={() => {}}
            onTeamAccessGranted={() => {}}
            myId="u1"
            myAvatar={null}
            teams={[]}
            myName="Me"
            onClose={() => {}}
            onResolve={() => {}}
            onUpdate={() => {}}
            onPostComment={() => {}}
            onCommentFail={() => {}}
            onCommentArrived={() => () => {}}
            onOpenCardRef={() => {}}
            onHover={() => {}}
            onOpenCrossCard={() => {}}
            lists={[]}
            onMark={() => {}}
            onMove={() => {}}
            onOpenTag={() => {}}
          />
        </EntityContext>
      ));
      mounted.push(() => utils.unmount());
      await settle();
      utils.getByRole('tab', { name: /Comments/ }).click();
      await settle();
      return utils;
    };

    const long = await open();
    expect(long.queryByText('said 10.')).toBeNull();
    long.getByRole('button', { name: /Load earlier/ }).click();
    await settle();
    expect(long.getByText('said 1.')).toBeInTheDocument();
    expect(long.getByText('said 10.')).toBeInTheDocument();
    expect(long.queryByRole('button', { name: /Load earlier/ })).toBeNull();
    long.unmount();

    count = 9;
    const short = await open();
    expect(short.getByText('said 1.')).toBeInTheDocument();
    expect(short.queryByRole('button', { name: /Load earlier/ })).toBeNull();
  });

  it('a store rename repaints the rendered markdown in one frame (#136)', async () => {
    // The comments/timeline fetches stay (their verdicts live in the PR
    // body); what #136 removes is the NAME COPY: the drawer's markdown
    // context now resolves tags/members/teams from the entity store, so
    // ONE store write re-renders every rendered body — no refetch, no
    // detail re-snapshot (docs/architecture/ui-data.md rule 2).
    const store = createEntityStore();
    store.writeTags('ws1', [{ id: 't1', name: 'olddesign' }]);

    vi.mocked(getCardComments).mockImplementation(async () => [
      comment('cm1', 'look at [#olddesign](tag:t1) please'),
    ]);

    const [cards, setCards] = createStore<{ list: CardView[] }>({
      list: [card('c1', { tags: [{ id: 't1', name: 'olddesign' }] })],
    });
    const utils = render(() => (
      <EntityContext value={store}>
        <CardDrawer
          cardId="c1"
          boardId="b1"
          clientOp={null}
          cards={cards.list}
          members={[]}
          workspaceId="ws1"
          workspaceTags={[]}
          crossCards={[]}
          canEdit={false}
          boardName="Board"
          accessDelegation={false}
          isWsAdmin={false}
          myWsRole={null}
          myTeamAdmin={null}
          onAccessGranted={() => {}}
          onTeamAccessGranted={() => {}}
          myId="u1"
          myAvatar={null}
          teams={[]}
          myName="Me"
          onClose={() => {}}
          onResolve={() => {}}
          onUpdate={() => {}}
          onPostComment={() => {}}
          onCommentFail={() => {}}
          onCommentArrived={() => () => {}}
          onOpenCardRef={() => {}}
          onHover={() => {}}
          onOpenCrossCard={() => {}}
          lists={[]}
          onMark={() => {}}
          onMove={() => {}}
          onOpenTag={() => {}}
        />
      </EntityContext>
    ));
    mounted.push(() => utils.unmount());
    await settle();
    utils.getByRole('tab', { name: /Comments/ }).click();
    await settle();
    expect(utils.container.querySelector('[data-tag-id="t1"]')?.textContent).toContain('olddesign');

    // The canonical test: one store write — as a teammate's tag-changed
    // relay would land it — updates the rendered chip in the same frame.
    store.writeTags('ws1', [{ id: 't1', name: 'newdesign' }]);
    flush();
    expect(utils.container.querySelector('[data-tag-id="t1"]')?.textContent).toContain('newdesign');
    // And nothing re-fetched: the rename rode the store, not a re-read.
    expect(getCardComments).toHaveBeenCalledTimes(1);
    expect(getCardEvents).not.toHaveBeenCalled();
  });

  it('a store rename repaints the activity trail in one frame, via the chip components (#136)', async () => {
    // The trail's chips read the store (timeline-text's TagRefChip /
    // PersonRefChip components — tracked JSX scopes, ui-data rule 3):
    // one store write repaints chip and actor with no re-fetch.
    const store = createEntityStore();
    store.writeTags('ws1', [{ id: 't1', name: 'oldtag' }]);
    store.writeMembers('ws1', [
      {
        user_id: 'u2',
        person_id: 'p2',
        role: 'member',
        display_name: 'Robin',
        email: 'robin@example.test',
        avatar_url: null,
        created_at: '',
      },
    ]);

    vi.mocked(getCardEvents).mockImplementation(async () => [
      {
        id: 7,
        kind: 'tags',
        detail: { added: [{ id: 't1', name: 'oldtag' }] },
        actor_id: 'p2',
        card_id: 'c1',
        created_at: '2026-01-02T00:00:00Z',
        agent: false,
      },
    ]);
    vi.mocked(getCardComments).mockImplementation(async () => []);

    const [cards] = createStore<{ list: CardView[] }>({ list: [card('c1')] });
    const utils = render(() => (
      <EntityContext value={store}>
        <CardDrawer
          cardId="c1"
          boardId="b1"
          clientOp={null}
          cards={cards.list}
          members={[]}
          workspaceId="ws1"
          workspaceTags={[]}
          crossCards={[]}
          canEdit={false}
          boardName="Board"
          accessDelegation={false}
          isWsAdmin={false}
          myWsRole={null}
          myTeamAdmin={null}
          onAccessGranted={() => {}}
          onTeamAccessGranted={() => {}}
          myId="u1"
          myAvatar={null}
          teams={[]}
          myName="Me"
          onClose={() => {}}
          onResolve={() => {}}
          onUpdate={() => {}}
          onPostComment={() => {}}
          onCommentFail={() => {}}
          onCommentArrived={() => () => {}}
          onOpenCardRef={() => {}}
          onHover={() => {}}
          onOpenCrossCard={() => {}}
          lists={[]}
          onMark={() => {}}
          onMove={() => {}}
          onOpenTag={() => {}}
        />
      </EntityContext>
    ));
    mounted.push(() => utils.unmount());
    await settle();
    utils.getByRole('tab', { name: 'Activity' }).click();
    await settle();
    expect(getCardEvents).toHaveBeenCalledTimes(1);
    expect(utils.container.querySelector('[data-tag-id="t1"]')?.textContent).toContain('oldtag');
    expect(utils.getByText('Robin')).toBeInTheDocument();

    // The canonical test: one store write repaints the trail — chip and
    // actor — in the same frame, with no re-fetch of the event page.
    store.writeTags('ws1', [{ id: 't1', name: 'newtag' }]);
    flush();
    expect(utils.container.querySelector('[data-tag-id="t1"]')?.textContent).toContain('newtag');
    expect(getCardEvents).toHaveBeenCalledTimes(1);
  });
});

// ── the drawer reads its card from the entity store (#134, phase 2) ──────
// ui-data rule 1: the drawer resolves its row through `cardById` at render
// time; the threaded slice is only the fallback for the moments the store
// cannot have the row (cold paint, provisional temp id).

describe('CardDrawer store-first card resolution (#134)', () => {
  /** A durable board snapshot that ingests one card into the store. */
  const durableSnapshot = (cards: CardView[]): BoardSnapshot =>
    ({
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
      lists: [
        {
          id: 'l1',
          board_id: 'b1',
          name: 'l1',
          position: 1,
          created_at: '',
          client_op: null,
          description: '',
          deleted_at: null,
          deleted_by: null,
          column_id: 'col',
          resolves_cards: false,
        },
      ],
      cards,
      revision: 1,
      myAccess: 'edit',
      denied: false,
    }) as unknown as BoardSnapshot;

  const renderDrawer = (
    store: ReturnType<typeof createEntityStore>,
    cards: CardView[],
    cardId = 'c1',
    clientOp: string | null = null,
  ) => {
    const utils = render(() => (
      <EntityContext value={store}>
        <CardDrawer
          cardId={cardId}
          boardId="b1"
          clientOp={clientOp}
          cards={cards}
          members={[]}
          workspaceId="ws1"
          workspaceTags={[]}
          crossCards={[]}
          canEdit={false}
          boardName="Board"
          accessDelegation={false}
          isWsAdmin={false}
          myWsRole={null}
          myTeamAdmin={null}
          onAccessGranted={() => {}}
          onTeamAccessGranted={() => {}}
          myId="u1"
          myAvatar={null}
          teams={[]}
          myName="Me"
          onClose={() => {}}
          onResolve={() => {}}
          onUpdate={() => {}}
          onPostComment={() => {}}
          onCommentFail={() => {}}
          onCommentArrived={() => () => {}}
          onOpenCardRef={() => {}}
          onHover={() => {}}
          onOpenCrossCard={() => {}}
          lists={[]}
          onMark={() => {}}
          onMove={() => {}}
          onOpenTag={() => {}}
        />
      </EntityContext>
    ));
    mounted.push(() => utils.unmount());
    return utils;
  };

  it('the store row wins over the slice, and an op write repaints in frame', async () => {
    const store = createEntityStore();
    store.ingestBoardSnapshot(durableSnapshot([card('c1', { title: 'Durable title' })]));
    const utils = renderDrawer(
      store,
      // The slice still holds a STALE copy — the store row must answer.
      [card('c1', { title: 'Stale slice title' })],
    );
    await settle();
    expect(utils.getByText('Durable title')).toBeInTheDocument();
    expect(utils.queryByText('Stale slice title')).not.toBeInTheDocument();

    // The canonical read: a store write (the op path's decode) repaints
    // the OPEN drawer with zero refetches — one flush, no engine churn.
    store.writeBoardOp(
      { kind: 'update-card', cardId: 'c1', title: 'Renamed in place' },
      '2026-01-03T00:00:00Z',
    );
    flush();
    expect(utils.getByText('Renamed in place')).toBeInTheDocument();
  });

  it('a provisional temp-id card still resolves from the slice (the swap case)', async () => {
    const store = createEntityStore();
    const utils = renderDrawer(
      store,
      // The provisional row: a temp id the store never carries, plus the
      // durable echo (same client_op, durable id) the swap resolves to.
      [card('temp-1', { client_op: 'op-1', title: 'Provisional' }), card('c1')],
      'temp-1',
      'op-1',
    );
    await settle();
    expect(utils.getByText('Provisional')).toBeInTheDocument();
  });
});

describe('CardDrawer comment draft', () => {
  it('is still there when the card is opened again', async () => {
    saveDraft('comment:c1', 'half a thought');
    useSearchParams()[1]({ tab: 'comments' }); // the composer lives there
    flush();
    const utils = render(() => (
      <EntityContext value={createEntityStore()}>
        <CardDrawer
          cardId="c1"
          boardId="b1"
          clientOp={null}
          cards={[card('c1')]}
          members={[]}
          workspaceId="ws1"
          workspaceTags={[]}
          crossCards={[]}
          canEdit={true}
          boardName="Board"
          accessDelegation={false}
          isWsAdmin={false}
          myWsRole={null}
          myTeamAdmin={null}
          onAccessGranted={() => {}}
          onTeamAccessGranted={() => {}}
          myId="u1"
          myAvatar={null}
          teams={[]}
          myName="Me"
          onClose={() => {}}
          onResolve={() => {}}
          onUpdate={() => {}}
          onPostComment={() => {}}
          onCommentFail={() => {}}
          onCommentArrived={() => () => {}}
          onOpenCardRef={() => {}}
          onHover={() => {}}
          onOpenCrossCard={() => {}}
          onOpenTag={() => {}}
          lists={[]}
          onMark={() => {}}
          onMove={() => {}}
        />
      </EntityContext>
    ));
    mounted.push(() => utils.unmount());
    await settle();
    expect(loadDraft('comment:c1')).toBe('half a thought');
    expect(utils.container.textContent).toContain('half a thought');
  });
});

describe('CardDrawer editing', () => {
  beforeEach(() => localStorage.clear());

  const open = (onUpdate: (...args: unknown[]) => void, onClose = () => {}) => {
    const [cards, setCards] = createStore<{ list: CardView[] }>({
      list: [card('c1', { description: 'first' })],
    });
    const utils = render(() => (
      <EntityContext value={createEntityStore()}>
        <CardDrawer
          cardId="c1"
          boardId="b1"
          clientOp={null}
          cards={cards.list}
          members={[]}
          workspaceId="ws1"
          workspaceTags={[]}
          crossCards={[]}
          canEdit={true}
          boardName="Board"
          accessDelegation={false}
          isWsAdmin={false}
          myWsRole={null}
          myTeamAdmin={null}
          onAccessGranted={() => {}}
          onTeamAccessGranted={() => {}}
          myId="u1"
          myAvatar={null}
          teams={[]}
          myName="Me"
          onClose={onClose}
          onResolve={() => {}}
          onUpdate={onUpdate}
          onPostComment={() => {}}
          onCommentFail={() => {}}
          onCommentArrived={() => () => {}}
          onOpenCardRef={() => {}}
          onHover={() => {}}
          onOpenCrossCard={() => {}}
          lists={[]}
          onMark={() => {}}
          onMove={() => {}}
          onOpenTag={() => {}}
        />
      </EntityContext>
    ));
    return { ...utils, setCards };
  };
  const editor = (utils: ReturnType<typeof open>) =>
    utils.container.querySelector<HTMLElement>('[contenteditable="true"]')!;

  it('does not save over a teammate, and says so', async () => {
    const onUpdate = vi.fn();
    const utils = open(onUpdate);
    await settle();
    utils.getByRole('button', { name: 'Edit' }).click();
    await settle();
    expect(document.activeElement).toBe(editor(utils));
    editor(utils).textContent = 'mine';
    fireEvent.input(editor(utils));
    utils.setCards((draft) => {
      draft.list[0] = card('c1', { description: 'theirs' });
    });
    await settle();
    editor(utils).blur();
    await settle();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(utils.getByRole('alert')).toHaveTextContent('Someone else changed');
    utils.getByRole('button', { name: 'Save' }).click();
    await settle();
    expect(onUpdate).toHaveBeenCalledWith('c1', { description: 'mine' }, null);
    utils.unmount();
  });

  it('saves a typed title to its own card when the drawer closes under it', async () => {
    const onUpdate = vi.fn();
    const utils = open(onUpdate);
    await settle();
    fireEvent.input(utils.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'two\nlines' },
    });
    utils.unmount();
    expect(onUpdate).toHaveBeenCalledWith('c1', { title: 'two lines' }, null);
  });

  it('keeps the editor open when the app loses focus', async () => {
    const onUpdate = vi.fn();
    const utils = open(onUpdate);
    await settle();
    utils.getByRole('button', { name: 'Edit' }).click();
    await settle();
    editor(utils).textContent = 'half';
    fireEvent.input(editor(utils));
    fireEvent.focusOut(editor(utils)); // focus stays on the editor
    await settle();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(editor(utils)).toBeInTheDocument();
    utils.getByRole('button', { name: 'Cancel' }).click();
    await settle();
    utils.unmount();
  });

  it('shows unsent text again, and calls only a real change a conflict', async () => {
    saveDraft('edit:description:c1', JSON.stringify({ base: 'first', draft: 'unsent' }));
    const utils = open(vi.fn());
    await settle();
    expect(editor(utils)).toHaveTextContent('unsent');
    expect(utils.queryByRole('alert')).toBeNull();
    utils.getByRole('button', { name: 'Cancel' }).click();
    await settle();
    expect(loadDraft('edit:description:c1')).toBe('');
    utils.unmount();
  });

  it('never sends a held title over a rename by itself', async () => {
    saveDraft('edit:title:c1', JSON.stringify({ base: 'Old name', draft: 'Mine' }));
    const onUpdate = vi.fn();
    const utils = open(onUpdate);
    await settle();
    fireEvent.blur(utils.getByRole('textbox', { name: 'Title' }));
    await settle();
    expect(onUpdate).not.toHaveBeenCalled();
    utils.getByRole('button', { name: 'Use mine' }).click();
    await settle();
    expect(onUpdate).toHaveBeenCalledWith('c1', { title: 'Mine' }, null);
    utils.unmount();
  });

  it('takes a second Enter to replace a teammate rename', async () => {
    const onUpdate = vi.fn();
    const utils = open(onUpdate);
    await settle();
    const field = utils.getByRole('textbox', { name: 'Title' });
    fireEvent.input(field, { target: { value: 'Mine' } });
    utils.setCards((draft) => {
      draft.list[0] = card('c1', { title: 'Theirs' });
    });
    await settle();
    fireEvent.keyDown(field, { key: 'Enter' });
    await settle();
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onUpdate).toHaveBeenCalledWith('c1', { title: 'Mine' }, null);
    utils.unmount();
  });

  it('Escape in the description editor leaves the editor, not the drawer', async () => {
    const onClose = vi.fn();
    const utils = open(vi.fn(), onClose);
    await settle();
    utils.getByRole('button', { name: 'Edit' }).click();
    await settle();
    fireEvent.keyDown(editor(utils), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    utils.unmount();
  });
});
