// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { OfflineComposer, OfflineNote } from '../OfflineNote';
import { refusedOffline } from '../OfflineToast';
import { liveQuery, useNavigate } from '@solidjs/router';
import { For, Show, createEffect, createSignal, onCleanup } from 'solid-js';

import { Avatar } from '../Avatar';
import { PendingBadge } from '../PendingBadge';
import { SmartTextarea } from './SmartTextarea';
import { tombstoneLine } from './lines';
import { createEngine, type OpSpec } from '../../lib/sync';
import { chatRowKey, mergeChatRows } from '../../lib/chat-rows';
import { chatSlice } from '../../lib/board-slices';
import { cachedStream, cancellable, cancelSignal } from '../../lib/cache';
import { createQueueSurface, CHAT_QUEUE_KIND } from '../../lib/outbox-authors';
import type { OutboxRecord } from '../../lib/outbox-store';
import { renderMarkdown } from '../../lib/markdown';
import { mentionIds, mentionTeamIds } from '../../lib/notification-text';
import {
  checkMentionAccess,
  grantMentionAccess,
  requestMentionAccess,
  type BlockedMention,
} from '../../lib/access';
import {
  boardStream,
  chatSeq,
  deleteBoardMessage,
  editBoardMessage,
  getBoardChatSnapshot,
  postBoardMessage,
  type BoardMessageRow,
  type CardView,
  type CrossCard,
} from '../../lib/boards';

import { type Member, type TeamView } from '../../lib/workspaces';
import {
  checkTeamMentionAccess,
  grantTeamMentionAccess,
  requestTeamMentionAccess,
  type BlockedTeam,
} from '../../lib/access';
import { errorMessage } from '../../lib/error-message';
import { captureChatMessageSent } from '../../lib/telemetry';
import { useOffline } from '../../lib/use-offline';

/**
 * The board-level chat — the card drawer's comment experience, lifted to
 * the whole board: live messages, avatars, own-vs-others bubbles, and
 * the same @mention surface (people + teams) in the composer. Embedded
 * in the board's side panel (the shell owns the chrome and the tabs).
 */
export function BoardChat(props: {
  boardId: string;
  /** The board's workspace — team chips link to team pages. */
  workspaceId: string;
  members: Member[];
  teams: TeamView[];
  /** This board's cards + cross-board cards — # citations resolve. */
  cards: CardView[];
  crossCards: CrossCard[];
  /** The workspace's boards — the # menu offers cross-board citations
   *  (chips serialize as [name](board:<uuid>) → board backlinks). */
  workspaceBoards?: { id: string; name: string }[];
  /** The workspace's tag vocabulary — # offers tags too. */
  workspaceTags: { id: string; name: string }[];
  boardName: string;
  canEdit: boolean;
  myId: string | null;
  myAvatar: string | null;
  myName: string;
  accessDelegation: boolean;
  isWsAdmin: boolean;
  /** The viewer's workspace role when it can delete others' messages
   *  (0057: owners/admins delete, they no longer edit others'). */
  myWsRole: 'owner' | 'admin' | null;
  /** Team admin of a team with edit access to this board — may delete. */
  myTeamAdmin: { teamId: string; teamName: string } | null;
  /** A mention-grant landed: mirror on the workspace relay. */
  onAccessGranted: (userIds: string[]) => void;
  onTeamAccessGranted: (teamIds: string[]) => void;
  /** Team/user chip hovers raise the detail card. */
  onHover: (target: { kind: 'user' | 'team'; id: string; rect: DOMRect } | null) => void;
  /** # citations open cards (this board) / cross-board cards. */
  onOpenCardRef: (num: number) => void;
  onOpenCrossCard: (cardId: string, anchor?: { commentId?: string; event?: string }) => void;
  /** A deep link (?chat=<message-id>) asks the panel to land on that
   *  exact message — mention backlinks click through to it. */
  anchorMessageId: () => string | null;
}) {
  // #260 — the offline honesty gate, same as the drawer's ChatPanel: an
  // empty list is only "no messages yet" when the engine ever saw an
  // answer (live or saved); offline with nothing saved it says the
  // honest thing instead, and the rows' edit/delete (which never queue)
  // wait for a connection.
  const offline = useOffline();
  type ChatSnapshot = { list: BoardMessageRow[] };
  /** A chat post's stored payload (#256): apply-shaped (the same literal
   *  the relay broadcasts) but sent via postBoardMessage — the record's
   *  kind ('board-chat-message') keeps the surfaces honest about that. */
  type ChatPostPayload = {
    kind: 'comment-created';
    tempId: string;
    cardId: string;
    body: string;
    author: string;
    authorId: string | null;
    avatarUrl: string | null;
    createdAt: string;
    clientOp: string;
    countBefore: number;
  };
  // Phase 4 (ADR-3): the chat panel consumes the board TOPIC's chat slice —
  // liveQuery dedupes by (name + args), so this shares the board engine's
  // one connection instead of opening its own producer and socket.
  const topicLive = liveQuery(boardStream, 'board');
  const engine = createEngine<ChatSnapshot>({
    // #241 — same lifetime contract as the drawer's engines: the engine
    // cancels on panel close (route leave / panel unmount); the cascade
    // unwinds the chain and the slice's finally releases the panel's
    // shared-topic subscription — the board route's own subscription
    // keeps the channel (the router refcounts consumers).
    streamSource: (key) => {
      const signal = cancelSignal();
      const stream = cachedStream(
        `board-chat:${key}`,
        // Perf mark: chat panel open → first value. Warm opens paint the
        // cached page instantly (cachedStream owns the mark), the live
        // value revalidates and refreshes the cache.
        () => chatSlice({ boardId: key, topic: (id) => topicLive(id), signal }),
        'board-chat-revalidate',
        'board-chat-open',
      );
      return cancellable<ChatSnapshot>(
        (async function* (): AsyncGenerator<ChatSnapshot> {
          for await (const list of stream) yield { list };
        })(),
        () => {
          stream.cancel();
          signal.fire();
        },
      );
    },
    key: () => props.boardId,
    empty: { list: [] },
    clone: (snapshot) => ({ list: snapshot.list.slice() }),
    // The shared chat merge (#230): kept rows win, and a kept provisional
    // row swaps to its durable identity when its echo lands mid-follow-up.
    // The row a UI affordance is open on (#230 reopened: an editor with a
    // typed draft, an armed delete) is HELD through the swap — it swaps
    // in place instead of being replaced, so its DOM survives with it.
    merge: (draft, snapshot, keep) => {
      mergeChatRows(draft, snapshot.list, keep, heldChatKey());
    },
    status: () => topicLive.status(props.boardId),
    refresh: async () => ({ list: await getBoardChatSnapshot(props.boardId) }),
  });

  // ── the durable queue for this panel's posts (#256) ──────────────────
  // A chat message survives the panel closing and the tab dying: the
  // record enqueues before the dispatch, replays as a pending row when
  // the chat reopens, and drains under the shared per-user Web Lock —
  // here while the panel lives, the app-wide drainer otherwise. The
  // RECORD kind is queue-only ('board-chat-message'): the board engine
  // must never adopt it (its payload is apply-shaped, but its send is
  // postBoardMessage, not the registry's addComment).
  const queue = createQueueSurface({
    engine,
    userId: () => props.myId,
    owns: (record) => record.kind === CHAT_QUEUE_KIND && record.boardId === props.boardId,
  });
  /** Rebuild a replayed message's engine spec from its stored record. */
  const chatSpecFromRecord = (record: OutboxRecord): OpSpec<ChatSnapshot> | null => {
    const payload = record.payload as ChatPostPayload | null;
    if (!payload || payload.kind !== 'comment-created') return null;
    return {
      kind: payload.kind,
      guards: [payload.tempId],
      tempIds: [payload.tempId],
      describe: () => 'send your message',
      apply: (current) => {
        if (!current.list.some((row) => row.id === payload.tempId)) {
          current.list.push({
            id: payload.tempId,
            body: payload.body,
            author: payload.author,
            author_id: payload.authorId,
            avatar_url: payload.avatarUrl,
            created_at: payload.createdAt,
            edited_at: null,
            client_op: payload.clientOp,
          });
          current.list = [...current.list].sort(
            (a, b) => chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at),
          );
        }
      },
      send: () => postBoardMessage(record.boardId, payload.body, payload.clientOp),
      resolveIds: (durable) => {
        const row = durable.list.find((entry) => entry.client_op === payload.clientOp);
        return row ? { [payload.tempId]: row.id } : {};
      },
      echo: (durable) => durable.list.some((row) => row.client_op === payload.clientOp),
    };
  };
  void queue.rehydrate(chatSpecFromRecord);
  onCleanup(() => queue.dispose());

  // Auto-follow: latest at the bottom.
  let scroller: HTMLDivElement | undefined;
  createEffect(
    () => engine.view().list.length,
    () => {
      queueMicrotask(() => {
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
      });
    },
  );

  // Deep link (?chat=<message-id>): scroll the cited message into view
  // and flash it. Retries as pages load in — the anchor lands as soon as
  // the row exists, then stops.
  let anchoredId: string | null = null;
  createEffect(
    () => [props.anchorMessageId(), engine.view().list.length] as const,
    ([anchorId]) => {
      if (!anchorId || anchoredId === anchorId) return;
      queueMicrotask(() => {
        const row = scroller?.querySelector(`[data-msg-id="${anchorId}"]`);
        if (!row) return;
        anchoredId = anchorId;
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        row.classList.add('orb-chat-anchor');
        setTimeout(() => row.classList.remove('orb-chat-anchor'), 2400);
      });
    },
  );

  // ── blocked mentions (people AND teams) — the same panel as the drawer
  const [blocked, setBlocked] = createSignal<BlockedMention[]>([]);
  const [blockedTeams, setBlockedTeams] = createSignal<BlockedTeam[]>([]);
  const [accessNote, setAccessNote] = createSignal<string | null>(null);
  const [accessBusy, setAccessBusy] = createSignal(false);
  const [accessBody, setAccessBody] = createSignal('');

  const checkBlocked = (text: string) => {
    const ids = mentionIds(text);
    const teamIds = mentionTeamIds(text);
    if (ids.length === 0 && teamIds.length === 0) return;
    setAccessBody(text.slice(0, 200));
    if (ids.length > 0) {
      void checkMentionAccess(props.boardId, ids)
        .then((people) => {
          if (people.length > 0) setBlocked(people);
        })
        .catch(() => {});
    }
    if (teamIds.length > 0) {
      void checkTeamMentionAccess(props.boardId, teamIds)
        .then((teams) => {
          if (teams.length > 0) setBlockedTeams(teams);
        })
        .catch(() => {});
    }
  };

  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  const showAccessNote = (text: string) => {
    setAccessNote(text);
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => setAccessNote(null), 4500);
  };
  onCleanup(() => clearTimeout(noteTimer));

  const grantAccess = async () => {
    if (accessBusy() || (blocked().length === 0 && blockedTeams().length === 0)) return;
    setAccessBusy(true);
    try {
      if (blocked().length > 0) {
        await grantMentionAccess({
          boardId: props.boardId,
          userIds: blocked().map((person) => person.userId),
          cardId: null,
          body: accessBody(),
        });
        props.onAccessGranted(blocked().map((person) => person.userId));
      }
      if (blockedTeams().length > 0) {
        await grantTeamMentionAccess({
          boardId: props.boardId,
          teamIds: blockedTeams().map((team) => team.teamId),
          cardId: null,
          body: accessBody(),
        });
        props.onTeamAccessGranted(blockedTeams().map((team) => team.teamId));
      }
      showAccessNote('Access granted — they can now see this board and just got your mention.');
      setBlocked([]);
      setBlockedTeams([]);
    } catch (error) {
      showAccessNote(errorMessage(error, 'Could not grant access'));
    } finally {
      setAccessBusy(false);
    }
  };

  const askAdmins = async () => {
    if (accessBusy() || (blocked().length === 0 && blockedTeams().length === 0)) return;
    setAccessBusy(true);
    try {
      if (blocked().length > 0) {
        await requestMentionAccess({
          boardId: props.boardId,
          userIds: blocked().map((person) => person.userId),
          cardId: null,
          body: accessBody(),
        });
      }
      if (blockedTeams().length > 0) {
        await requestTeamMentionAccess({
          boardId: props.boardId,
          teamIds: blockedTeams().map((team) => team.teamId),
          cardId: null,
          body: accessBody(),
        });
      }
      showAccessNote("Asked the workspace admins — you'll be notified when they decide.");
      setBlocked([]);
      setBlockedTeams([]);
    } catch (error) {
      showAccessNote(errorMessage(error, 'Could not ask the admins'));
    } finally {
      setAccessBusy(false);
    }
  };

  const [draft, setDraft] = createSignal('');
  const post = () => {
    const body = draft().trim();
    if (!body || refusedOffline()) return;
    setDraft('');
    const clientOp = crypto.randomUUID();
    const payload = {
      kind: 'comment-created' as const,
      tempId: crypto.randomUUID(),
      cardId: props.boardId,
      body,
      author: props.myName,
      authorId: props.myId,
      avatarUrl: props.myAvatar,
      createdAt: new Date().toISOString(),
      clientOp,
      countBefore: 0,
    };
    // #256 — the durable record, enqueued before the dispatch: a
    // transport failure parks (the message is never lost), a refusal
    // keeps the plain reason, and a closed panel's record is the app
    // drainer's to send.
    const record: OutboxRecord = {
      id: crypto.randomUUID(),
      userId: props.myId ?? '',
      boardId: props.boardId,
      kind: CHAT_QUEUE_KIND,
      payload,
      enqueuedAt: Date.now(),
      attempts: 0,
      summary: `Send “${body.length > 40 ? `${body.slice(0, 40)}…` : body}” to the board chat`,
    };
    const tracked = queue.author(record, () =>
      postBoardMessage(props.boardId, body, clientOp).then((ack) => {
        // The op reports mentions it could not deliver (0104) — the
        // server truth behind the composer's pre-flight guess.
        const withheld = ack.withheld;
        if (withheld.users.length > 0 || withheld.teams.length > 0) {
          const names = [
            ...withheld.users.map((person) => person.name),
            ...withheld.teams.map((team) => `@${team.name}`),
          ].join(', ');
          showAccessNote(`Not delivered to ${names} — they can't see this board.`);
        }
        return ack;
      }),
    );
    engine.mutate(
      {
        kind: payload.kind,
        guards: [payload.tempId],
        tempIds: [payload.tempId],
        // #121 — the chat engines' kinds aren't registry kinds; literal
        // copy keeps the toast specific without a describer record.
        describe: () => 'send your message',
        apply: (current) => {
          current.list.push({
            id: payload.tempId,
            body,
            author: payload.author,
            author_id: payload.authorId,
            avatar_url: payload.avatarUrl,
            created_at: payload.createdAt,
            edited_at: null,
            client_op: payload.clientOp,
          });
          current.list = [...current.list].sort(
            (a, b) => chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at),
          );
        },
        // The queue-tracked send: an ACK deletes the record, a transport
        // failure parks (the row stays pending), a refusal fails the op.
        send: () => tracked.send(),
        parkOnTransport: tracked.parkOnTransport,
        // #230 — the create mints the durable id its follow-ups (an edit
        // or delete inside the provisional window) send: straight off the
        // ACK when the server returns the row, and off the retiring echo
        // otherwise. Keyed by the temp id the follow-ups await on.
        resolveAck: (ack) => {
          const id = (ack as { id?: string } | null | undefined)?.id;
          return id ? { [payload.tempId]: id } : {};
        },
        resolveIds: (durable) => {
          const row = durable.list.find((entry) => entry.client_op === clientOp);
          return row ? { [payload.tempId]: row.id } : {};
        },
        // The board chat's behavior event (a card comment is a different
        // surface; the board chat is the collaboration pulse).
        telemetry: () => captureChatMessageSent({ boardId: props.boardId, length: body.length }),
        echo: (durable) => durable.list.some((row) => row.client_op === clientOp),
      },
      record.id,
    );
    checkBlocked(body);
  };

  // ── edit + delete (0057): EDIT is the author's alone. DELETE is
  // role-scoped — author, workspace owners/admins, and team admins of a
  // team with edit access to this board. The server re-checks; this only
  // decides which affordances to show.
  const canEditMsg = (message: BoardMessageRow) =>
    props.canEdit && !message.deleted_at && message.author_id === props.myId;
  const canDeleteMsg = (message: BoardMessageRow) =>
    props.canEdit &&
    !message.deleted_at &&
    (message.author_id === props.myId || Boolean(props.myWsRole) || Boolean(props.myTeamAdmin));
  /** The role this viewer deletes under (optimistic tombstone stamp; the
   *  RPC's value wins on echo). */
  const deleteAsFor = (
    message: BoardMessageRow,
  ): {
    role: 'author' | 'owner' | 'admin' | 'team_admin';
    teamId: string | null;
  } => {
    if (message.author_id === props.myId) return { role: 'author', teamId: null };
    if (props.myWsRole) return { role: props.myWsRole, teamId: null };
    return { role: 'team_admin', teamId: props.myTeamAdmin?.teamId ?? null };
  };
  const [editingId, setEditingId] = createSignal<string | null>(null);
  // The open editor's stable address (#230 reopened): the row's
  // chatRowKey, which the provisional→durable id swap leaves untouched.
  // The render gate compares THIS, never editingId — the id goes stale
  // mid-edit when the swap rewrites it.
  const [editingKey, setEditingKey] = createSignal<string | null>(null);
  const [editDraft, setEditDraft] = createSignal('');
  // The armed delete's address: a chatRowKey for the same reason (#230
  // reopened) — an id-addressed confirm silently disarms at the swap.
  const [confirmId, setConfirmId] = createSignal<string | null>(null);
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(confirmTimer));

  let editOriginal = '';
  // The row's client_op at editor-open time: the identity that survives
  // the provisional→durable id swap (#230) — the editor can stay open
  // across the swap, and the id it captured goes stale.
  let editClientOp: string | null = null;
  const startEdit = (message: BoardMessageRow) => {
    setEditingId(message.id);
    setEditingKey(chatRowKey(message));
    setEditDraft(message.body);
    editOriginal = message.body;
    editClientOp = message.client_op;
  };
  /** #230 reopened — the key of the row a surface is interacting with:
   *  the merge holds it through the identity swap (in place, DOM and
   *  focus intact) so the editor or armed delete outlives it. */
  const heldChatKey = () => editingKey() ?? confirmId();
  /** Optimistic edit: the bubble swaps instantly, the guard holds until
   *  the live echo carries the new body. An unchanged body closes the
   *  editor without stamping an edit. A just-posted row still carries
   *  its provisional id: the op queues behind the create (awaits) and
   *  sends the durable id the create resolved (#230) — never the
   *  provisional one. */
  const saveEdit = () => {
    const id = editingId();
    const body = editDraft().trim();
    if (!id || !body) return;
    if (body === editOriginal) {
      setEditingId(null);
      setEditingKey(null);
      return;
    }
    if (refusedOffline()) return;
    const clientOp = editClientOp;
    const editedAt = new Date().toISOString();
    setEditingId(null);
    setEditingKey(null);
    engine.mutate({
      kind: 'message-edited',
      guards: [id],
      awaits: [id],
      describe: () => 'save that edit',
      apply: (draft) => {
        // The row may have swapped to its durable id while the editor
        // was open — client_op is the stable address across the swap.
        const row = draft.list.find(
          (entry) => entry.id === id || (clientOp !== null && entry.client_op === clientOp),
        );
        if (row) {
          row.body = body;
          row.edited_at = editedAt;
        }
      },
      send: (resolved) => editBoardMessage(resolved[id] ?? id, body),
      echo: (durable) =>
        clientOp !== null
          ? durable.list.some((row) => row.client_op === clientOp && row.body === body)
          : durable.list.some((row) => row.id === id && row.body === body),
    });
  };
  /** Optimistic delete: the row becomes a tombstone in place (who deleted
   *  it, in what role); the guard holds until the echo carries the
   *  server-stamped trail. A just-posted row still carries its
   *  provisional id: the op queues behind the create (awaits) and sends
   *  the durable id the create resolved (#230). */
  const removeMessage = (message: BoardMessageRow) => {
    if (refusedOffline()) return;
    const as = deleteAsFor(message);
    const at = new Date().toISOString();
    engine.mutate({
      kind: 'message-deleted',
      guards: [message.id],
      awaits: [message.id],
      describe: () => 'delete that message',
      apply: (draft) => {
        const row = draft.list.find(
          (entry) =>
            entry.id === message.id ||
            (message.client_op !== null && entry.client_op === message.client_op),
        );
        if (row) {
          row.deleted_at = at;
          row.deleted_by = props.myId;
          row.deleted_as = as.role;
          row.deleted_as_team_id = as.teamId;
          row.body = '';
        }
      },
      send: (resolved) => deleteBoardMessage(resolved[message.id] ?? message.id),
      echo: (durable) =>
        message.client_op !== null
          ? durable.list.some(
              (row) => row.client_op === message.client_op && Boolean(row.deleted_at),
            )
          : durable.list.some((row) => row.id === message.id && Boolean(row.deleted_at)),
    });
  };
  /** Two-step delete: the first click arms ("Delete?"), the second fires.
   *  The armed state is keyed by chatRowKey (#230 reopened): a confirm
   *  armed on a provisional row stays armed across the id swap. */
  const askDelete = (message: BoardMessageRow) => {
    if (confirmId() === chatRowKey(message)) {
      clearTimeout(confirmTimer);
      setConfirmId(null);
      removeMessage(message);
    } else {
      setConfirmId(chatRowKey(message));
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(() => setConfirmId(null), 3000);
    }
  };

  const markdownContext = () => ({
    members: props.members,
    // Boards the viewer can reach: board chips resolve current names and
    // render locked when the viewer can't see the board (backlinks must
    // not name boards a reader has no access to).
    boards: props.workspaceBoards ?? [],
    teams: props.teams,
    // Tag chips render the tag's current name — renames update the chat live.
    tags: props.workspaceTags,
    // # citations in board chat resolve across the org (same maps the
    // card drawer uses); chips read "Board › Card title".
    cardNumbers: [
      ...props.cards.map((c) => c.number).filter((number): number is number => number !== null),
      ...props.crossCards
        .map((c) => c.number)
        .filter((number): number is number => number !== null),
    ],
    cardRefs: new Map<number, { title: string | null; board: string }>(
      [
        ...props.cards.map((c) => [c.number, { title: c.title, board: props.boardName }]),
        ...props.crossCards.map((c) => [c.number, { title: c.title, board: c.board_name }]),
      ].filter(([num]) => num !== null) as [number, { title: string | null; board: string }][],
    ),
    accessibleCardIds: new Set<string>([
      ...props.cards.map((c) => c.id),
      ...props.crossCards.map((c) => c.id),
    ]),
    crossCards: new Map(
      props.crossCards.map((c) => [c.id, { title: c.title, board: c.board_name }]),
    ),
  });

  const navigate = useNavigate();
  /** Team chips in messages route to the team page; # citations open the
   *  card (this board) or its board (cross-board). */
  const onBodyClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const user = target?.closest?.('[data-user-id]');
    if (user) {
      event.preventDefault();
      navigate(`/u/${user.getAttribute('data-user-id') ?? ''}`);
      return;
    }
    const chip = target?.closest?.('[data-team-id]');
    if (chip && props.workspaceId) {
      event.preventDefault();
      navigate(`/w/${props.workspaceId}/t/${chip.getAttribute('data-team-id') ?? ''}`);
      return;
    }
    const tag = target?.closest?.('[data-tag-id]');
    if (tag && props.workspaceId) {
      event.preventDefault();
      navigate(`/w/${props.workspaceId}/tags/${tag.getAttribute('data-tag-id') ?? ''}`);
      return;
    }
    const ref = target?.closest?.('[data-card-ref]');
    if (ref) {
      event.preventDefault();
      props.onOpenCardRef(Number(ref.getAttribute('data-card-ref')));
      return;
    }
    const cross = target?.closest?.('[data-card-id]');
    if (cross) {
      event.preventDefault();
      // Backlink anchors ride on the chip: open the citing comment /
      // description event, not just the card.
      props.onOpenCrossCard(cross.getAttribute('data-card-id') ?? '', {
        commentId: cross.getAttribute('data-comment-id') ?? undefined,
        event: cross.getAttribute('data-event') ?? undefined,
      });
      return;
    }
    const board = target?.closest?.('[data-board-id]');
    if (board) {
      event.preventDefault();
      // A backlink chip carries the citing message: land ON it, not just
      // on the board.
      const anchor = board.getAttribute('data-message-id');
      navigate(`/b/${board.getAttribute('data-board-id') ?? ''}${anchor ? `?chat=${anchor}` : ''}`);
    }
  };

  /** Hovering a team chip raises its profile card; leaving chips clears. */
  const onChipHover = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const chip = target?.closest?.('[data-team-id]');
    if (chip) {
      const rect = chip.getBoundingClientRect();
      props.onHover({
        kind: 'team',
        id: chip.getAttribute('data-team-id') ?? '',
        rect,
      });
    } else if (target?.closest?.('[data-user-id]')) {
      const userChip = target!.closest('[data-user-id]') as HTMLElement | null;
      if (userChip) {
        props.onHover({
          kind: 'user',
          id: userChip.getAttribute('data-user-id') ?? '',
          rect: userChip.getBoundingClientRect(),
        });
      }
    } else {
      props.onHover(null);
    }
  };

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div ref={scroller} class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <Show
          when={engine.view().list.length > 0}
          fallback={
            <Show
              when={offline() && !engine.resolved()}
              fallback={
                <p class="py-8 text-center text-xs text-neutral-400">
                  No messages yet — say hi, @mention people or teams.
                </p>
              }
            >
              {/* #260: never loaded on this device + offline ≠ "no
                  messages yet" — the chat may have history; the device
                  just can't reach it. The composer below still queues. */}
              <p class="py-8 text-center text-xs text-neutral-400">
                Messages need a connection — this chat isn't saved on this device yet.
              </p>
            </Show>
          }
        >
          <ul class="flex flex-col gap-3">
            <For each={engine.view().list}>
              {(message) => {
                const mine = () => message.author_id !== null && message.author_id === props.myId;
                return (
                  <li
                    data-msg-id={message.id}
                    class={`group flex items-start gap-2 ${mine() ? 'flex-row-reverse' : ''}`}
                  >
                    <Avatar src={message.avatar_url} name={message.author} size="sm" />
                    <div
                      class={`flex min-w-0 max-w-[85%] flex-col ${mine() ? 'items-end text-right' : ''}`}
                    >
                      <p
                        class={`flex items-center gap-2 text-[11px] text-neutral-400 ${mine() ? 'flex-row-reverse' : ''}`}
                      >
                        <span class="font-semibold text-neutral-500 dark:text-neutral-300">
                          {mine() ? 'You' : message.author}
                        </span>
                        <Show when={message.agent}>
                          {
                            <span
                              class="rounded bg-indigo-100 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300"
                              title="Sent through an MCP connection"
                            >
                              Agent
                            </span>
                          }
                        </Show>
                        <time>
                          {new Date(message.created_at).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </time>
                        <Show when={message.edited_at && !message.deleted_at}>
                          <span
                            class="italic"
                            title={`Edited ${new Date(message.edited_at!).toLocaleString(
                              undefined,
                              {
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                              },
                            )}`}
                          >
                            (edited)
                          </span>
                        </Show>
                        {/* The pending marker (#146): this row's op (the
                            send, an edit, a delete) is still in flight —
                            the engine already knows, the badge just shows
                            it. */}
                        <PendingBadge when={engine.isSaving(message.id)} />
                        {/* Offline (#260) the row's edit/delete can never
                            land (they don't queue like the composer), so
                            the affordances wait for a connection. */}
                        <Show when={!offline() && (canEditMsg(message) || canDeleteMsg(message))}>
                          <span
                            class={[
                              'flex items-center gap-1 transition-opacity',
                              confirmId() === chatRowKey(message)
                                ? 'opacity-100'
                                : 'opacity-0 group-hover:opacity-100',
                            ]}
                          >
                            <Show when={canEditMsg(message)}>
                              <button
                                type="button"
                                title="Edit message"
                                class="rounded px-1 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                                onClick={() => startEdit(message)}
                              >
                                ✏️
                              </button>
                            </Show>
                            <Show when={canDeleteMsg(message)}>
                              <button
                                type="button"
                                title={
                                  confirmId() === chatRowKey(message)
                                    ? 'Click again to delete'
                                    : 'Delete message'
                                }
                                class={[
                                  'rounded px-1 text-[10px] font-semibold hover:bg-neutral-200 dark:hover:bg-neutral-700',
                                  { 'text-red-500': confirmId() === chatRowKey(message) },
                                ]}
                                onClick={() => askDelete(message)}
                              >
                                {confirmId() === chatRowKey(message) ? 'Delete?' : '🗑'}
                              </button>
                            </Show>
                          </span>
                        </Show>
                      </p>
                      <Show
                        when={!message.deleted_at}
                        fallback={
                          // The deletion trail: real mention chips (avatars,
                          // hovers, rename-proof) + the role the deleter held.
                          <p
                            class="prose-card mt-0.5 text-xs italic text-neutral-400"
                            // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
                            innerHTML={renderMarkdown(
                              tombstoneLine(
                                message,
                                props.myId,
                                props.members,
                                props.teams,
                                'message',
                              ),
                              markdownContext(),
                            )}
                            onClick={onBodyClick}
                            onMouseOver={onChipHover}
                          />
                        }
                      >
                        <Show
                          // Keyed by chatRowKey, not the id (#230 reopened):
                          // the id swaps mid-edit, the key doesn't — an
                          // editor opened on a provisional row stays open
                          // across the swap, draft and focus intact.
                          when={editingKey() !== chatRowKey(message)}
                          fallback={
                            <form
                              class={[
                                'mt-0.5 flex w-full flex-col gap-1.5',
                                { 'text-left': mine() },
                              ]}
                              onSubmit={(event) => {
                                event.preventDefault();
                                saveEdit();
                              }}
                            >
                              <SmartTextarea
                                value={editDraft()}
                                onInput={setEditDraft}
                                members={props.members}
                                teams={props.teams}
                                cards={props.cards}
                                workspaceTags={props.workspaceTags}
                                crossCards={props.crossCards}
                                workspaceBoards={props.workspaceBoards}
                                boardName={props.boardName}
                                board={{ id: props.boardId, name: props.boardName }}
                                rows={2}
                                sendOnEnter
                                onSend={() => saveEdit()}
                                placeholder="Edit message…"
                              />
                              <div class="flex items-center justify-end gap-2 text-xs">
                                <button
                                  type="button"
                                  class="rounded-md px-2 py-0.5 font-medium text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                  onClick={() => {
                                    setEditingId(null);
                                    setEditingKey(null);
                                  }}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={!editDraft().trim()}
                                  class="rounded-md bg-indigo-600 px-2.5 py-0.5 font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
                                >
                                  Save
                                </button>
                              </div>
                            </form>
                          }
                        >
                          <div
                            class={`prose-card mt-0.5 rounded-xl px-3 py-2 text-left text-sm leading-relaxed ${
                              mine()
                                ? 'bg-indigo-600 text-white! dark:bg-indigo-500'
                                : 'bg-neutral-100 dark:bg-neutral-800/60'
                            }`}
                            // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
                            innerHTML={renderMarkdown(message.body, markdownContext())}
                            onClick={onBodyClick}
                            onMouseOver={onChipHover}
                          />
                        </Show>
                      </Show>
                    </div>
                  </li>
                );
              }}
            </For>
          </ul>
          {/* #260 — with rows saved on the device, their edit/delete (and
              any older page) wait for a connection: the shared note
              under the list is why, where the affordances went. The
              empty case needs no second note — its honest face says it. */}
          <Show when={engine.view().list.length > 0}>
            <OfflineNote />
          </Show>
        </Show>
      </div>

      <div class="shrink-0 border-t border-neutral-100 px-4 py-3 dark:border-neutral-800">
        <Show
          when={blocked().length > 0 || blockedTeams().length > 0 || accessNote()}
          fallback={<span />}
        >
          <div class="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-800 dark:bg-amber-950/50">
            <Show
              when={blocked().length > 0 || blockedTeams().length > 0}
              fallback={
                <p class="flex items-start gap-2 text-amber-800 dark:text-amber-200">
                  <span class="flex-1">{accessNote()}</span>
                  <button
                    type="button"
                    class="font-semibold text-amber-500 hover:text-amber-800 dark:hover:text-amber-200"
                    onClick={() => setAccessNote(null)}
                  >
                    ×
                  </button>
                </p>
              }
            >
              <p class="font-semibold text-amber-900 dark:text-amber-100">
                {[
                  ...blocked().map((person) => person.name),
                  ...blockedTeams().map((team) => `@${team.name}`),
                ].join(', ')}{' '}
                can’t see this board — no notification was sent.
              </p>
              <div class="mt-2 flex flex-wrap items-center gap-2">
                <Show
                  when={props.accessDelegation || props.isWsAdmin}
                  fallback={
                    <button
                      type="button"
                      disabled={accessBusy()}
                      class="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                      onClick={() => void askAdmins()}
                    >
                      {accessBusy() ? 'Asking…' : 'Ask admins to grant access'}
                    </button>
                  }
                >
                  <button
                    type="button"
                    disabled={accessBusy()}
                    class="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    onClick={() => void grantAccess()}
                  >
                    {accessBusy() ? 'Granting…' : 'Give access & notify'}
                  </button>
                </Show>
                <button
                  type="button"
                  class="rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900"
                  onClick={() => {
                    setBlocked([]);
                    setBlockedTeams([]);
                  }}
                >
                  Ignore
                </button>
              </div>
            </Show>
          </div>
        </Show>

        <Show
          when={props.canEdit}
          fallback={
            <Show
              when={offline()}
              fallback={
                <p class="text-center text-xs text-neutral-400">
                  View only — ask an admin for write access to chat.
                </p>
              }
            >
              <OfflineComposer what="chatting" />
            </Show>
          }
        >
          <form
            class="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              post();
            }}
          >
            <SmartTextarea
              value={draft()}
              onInput={setDraft}
              members={props.members}
              teams={props.teams}
              cards={props.cards}
              workspaceTags={props.workspaceTags}
              crossCards={props.crossCards}
              workspaceBoards={props.workspaceBoards}
              boardName={props.boardName}
              board={{ id: props.boardId, name: props.boardName }}
              rows={2}
              sendOnEnter
              onSend={() => post()}
              placeholder="Message the board… @ to mention, # to cite a card or tag"
            />
            <div class="flex items-center justify-between">
              <span class="text-[10px] text-neutral-400">
                <kbd class="rounded border border-neutral-200 px-1 dark:border-neutral-700">
                  Enter
                </kbd>{' '}
                to send ·<span class="font-semibold">#</span> cite
              </span>
              <button
                type="submit"
                disabled={!draft().trim()}
                class="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                Send
              </button>
            </div>
          </form>
        </Show>
      </div>
    </div>
  );
}
