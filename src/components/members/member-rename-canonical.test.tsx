// The canonical test for a member display-name change, at the store's
// write path (card #134 closeout). There is NO UI for renaming another
// member — display names are edited only by their owner on /profile — so
// this is the Playwright-level journey's unit counterpart: it drives the
// store's `writeMembers` path the way a rename would land (the op mirror,
// the workspace relay, a snapshot merge), and asserts every surface
// reading the roster by id repaints from the ONE write — the roster row
// and a rendered @mention chip — with no refetch of anything
// (docs/architecture/ui-data.md: a name lives in exactly one place, the
// store; every surface resolves it by id at render time).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush } from 'solid-js';
import { render } from '@solidjs/testing-library';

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
    // The router's `query` still reaches the real module through
    // lib/workspaces' re-exports — mock it as a passthrough so the drawer's
    // import graph loads (the journeys exercise none of it).
    query: (...args: unknown[]) => args[0],
    action: (fn: unknown) => fn,
    revalidate: vi.fn(),
  };
});

// The topic arm (card #290; #296 removed its flag) picks the v2 hub in the
// browser and the boardSeed handle only under the server render. This
// test drives the drawer's comment slice from one pushed composite, so
// the arm is held on the boardSeed handle — the slices are topic-agnostic
// (board-slices.ts); what is under test is the store's one-write repaint.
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

import { CardDrawer } from '../board/CardDrawer';
import { MembersList } from './MembersList';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import { getCardComments, getCardEvents } from '../../lib/boards';
import type { CardView, CommentRow } from '../../lib/boards';

const card = (id: string): CardView => ({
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
    author: 'Robin',
  }) as CommentRow;

const memberRow = (display_name: string) => ({
  user_id: 'u2',
  person_id: 'p2',
  role: 'member' as const,
  display_name,
  email: 'robin@example.test',
  avatar_url: null,
  created_at: '2026-01-01T00:00:00Z',
});

const mounted: Array<() => void> = [];
afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

describe('a member display-name rename (the writeMembers path) reaches every surface in one write', () => {
  it('the roster and a rendered @mention chip repaint from one store write, no refetch', async () => {
    vi.mocked(getCardComments).mockImplementation(async () => [
      comment('cm1', 'handing this to [@Robin](team:p2) today'),
    ]);

    const store = createEntityStore();
    // The rename's BEFORE state, as any ingest would have written it.
    store.writeMembers('ws1', [memberRow('Robin')]);

    // Surface 1 — the roster (the members page reads the store by workspace).
    const roster = render(() => (
      <EntityContext value={store}>
        <MembersList
          workspaceId="ws1"
          members={[]}
          meId="u1"
          isAdmin={() => true}
          isOwner={() => true}
          onError={() => {}}
          onRunOp={() => {}}
        />
      </EntityContext>
    ));
    mounted.push(() => roster.unmount());

    // Surface 2 — the card drawer with a rendered mention chip naming her.
    // The slice members prop carries NOTHING — the chip must resolve the
    // store (ui-data rule 2), which is exactly what the rename exercises.
    const cards: CardView[] = [card('c1')];
    const drawer = render(() => (
      <EntityContext value={store}>
        <CardDrawer
          cardId="c1"
          boardId="b1"
          clientOp={null}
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
    mounted.push(() => drawer.unmount());

    drawer.getByRole('tab', { name: /Comments/ }).click();
    // The chips render on the comments tab; the comment's mention resolves to
    // the store's name inside the tracked context.
    await vi.waitFor(() => {
      expect(roster.container.textContent).toContain('Robin');
      expect(drawer.container.querySelector('.orb-mention[data-user-id="u2"]')?.textContent).toBe(
        '@Robin',
      );
    });
    expect(getCardComments).toHaveBeenCalledTimes(1);

    // THE RENAME: one writeMembers call — the row patch a profile rename
    // delivers — and nothing else. No prop changes, no refetch, no
    // re-snapshot.
    store.writeMembers('ws1', [memberRow('Robin B')]);
    flush();

    expect(roster.container.textContent).toContain('Robin B');
    expect(drawer.container.querySelector('.orb-mention[data-user-id="u2"]')?.textContent).toBe(
      '@Robin B',
    );
    // Nothing re-fetched: the repaint rode the store, not a re-read.
    expect(getCardComments).toHaveBeenCalledTimes(1);
    expect(getCardEvents).not.toHaveBeenCalled();
  });
});
