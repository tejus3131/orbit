// Extracted from BoardChat (card #137): the board chat's message state
// — the live engine, the durable post queue (#256), and the optimistic
// post/edit/delete ops. The hook is called once from the panel so every
// signal/engine keeps the panel as its owner (a pure move, no
// behaviour change): state that must survive re-renders (drafts, open
// editors, armed deletes) cannot live in a render-only child.
import { createEffect, createSignal, onCleanup } from 'solid-js';

import { refusedOffline } from '../../OfflineToast';
import { loadDraft, saveDraft } from '../../../lib/draft-store';
import { createEngine, type OpSpec } from '../../../lib/sync';
import { stampBoardChatSeen } from '../../../lib/board-chat-seen';
import { chatRowKey, mergeChatRows } from '../../../lib/chat-rows';
import { chatSlice } from '../../../lib/board-slices';
import { cachedStream, cancellable, cancelSignal } from '../../../lib/cache';
import { CHAT_PAGE, mayHaveEarlier } from '../../../lib/earlier';
import { boardTopicArm } from '../../../lib/rt/topic-arm';
import {
  CHAT_INDEX_MAX,
  boardChatIndexKey,
  freshChatRows,
  messageKey,
  putChatPage,
  putChatRow,
  readChatPage,
} from '../../../lib/chat-cache';
import { createQueueSurface, CHAT_QUEUE_KIND } from '../../../lib/outbox-authors';
import type { OutboxRecord } from '../../../lib/outbox-store';
import {
  boardSeed,
  chatSeq,
  deleteBoardMessage,
  editBoardMessage,
  getBoardChatPage,
  getBoardChatSnapshot,
  postBoardMessage,
  type BoardMessageRow,
} from '../../../lib/boards';
import { captureChatMessageSent } from '../../../lib/telemetry';
import type { ChatPostPayload, ChatSnapshot, BoardChatProps } from './types';

export function createBoardChatMessages(
  props: BoardChatProps,
  {
    checkBlocked,
    showAccessNote,
  }: {
    checkBlocked: (text: string) => void;
    showAccessNote: (text: string) => void;
  },
) {
  // Phase 4 (ADR-3): the chat panel consumes the board TOPIC's chat slice —
  // liveQuery dedupes by (name + args), so this shares the board engine's
  // one connection instead of opening its own producer and socket.
  const topicLive = boardSeed;
  const engine = createEngine<ChatSnapshot>({
    // #241 — same lifetime contract as the drawer's engines: the engine
    // cancels on panel close (route leave / panel unmount); the cascade
    // unwinds the chain and the slice's finally releases the panel's
    // shared-topic subscription — the board route's own subscription
    // keeps the channel (the router refcounts consumers).
    streamSource: (key) => {
      const signal = cancelSignal();
      // #134 — the read state must not lag the panel's own paint. The
      // composite's chat slice can re-deliver a row long after the panel
      // showed it (the cached seed paints instantly; the topic's live
      // yield rides the shared board connection and can land much later
      // on a slow fabric), and until it does the 💬 dot counts a message
      // the user has already read as unread — with the debounced server
      // write firing from wherever the delivery finally lands. Every
      // list the panel DELIVERS is seen: durable rows only (the server
      // clock, never an optimistic echo's client stamp), and the
      // monotonic gate in stampBoardChatSeen keeps a resync's
      // re-delivery push-free.
      const stampDelivered = (list: BoardMessageRow[]) => {
        stampBoardChatSeen(key, list.length > 0 ? +new Date(list[list.length - 1]!.created_at) : 0);
      };
      const stream = cachedStream(
        `board-chat:${key}`,
        // Perf mark: chat panel open → first value. Warm opens paint the
        // cached page instantly (cachedStream owns the mark), the live
        // value revalidates and refreshes the cache.
        // Card #290 — the topic accessor is the arm: the board topic's v2
        // hub in the browser (the transport's rows, one socket); this
        // file's own v1 liveQuery handle for the server render. The
        // slices are topic-agnostic — both arms feed them unchanged.
        () =>
          chatSlice({
            boardId: key,
            topic: (id) => boardTopicArm(id, (b) => topicLive(b), signal),
            signal,
          }),
        'board-chat-revalidate',
        'board-chat-open',
      );
      return cancellable<ChatSnapshot>(
        (async function* (): AsyncGenerator<ChatSnapshot> {
          for await (const list of stream) {
            // #149 — the rows themselves write through under their natural
            // ids (`message:${id}` + the board's index): the offline reload
            // paints the history the device has seen, not just the window
            // the view-shaped snapshot happened to hold. Fire-and-forget —
            // the write never blocks the merge.
            void putChatPage(boardChatIndexKey(key), messageKey, list, CHAT_INDEX_MAX);
            stampDelivered(list);
            yield { list };
          }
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
    refresh: async () => {
      const list = await getBoardChatSnapshot(props.boardId);
      // The refresh path delivers durable rows too — same contract as
      // the stream path above (#134).
      stampBoardChatSeen(
        props.boardId,
        list.length > 0 ? +new Date(list[list.length - 1]!.created_at) : 0,
      );
      return { list };
    },
  });

  // ── older pages (#225): the live slice carries the newest 100 ────────
  // The comments pattern: loaded older pages live OUTSIDE the engine's
  // snapshot (the topic only ever carries the newest window), the merged
  // accessor appends them below it. Edit/delete of an older row applies
  // optimistically in the `older` signal (see the two ops below).
  const [older, setOlder] = createSignal<BoardMessageRow[]>([]);
  const [loadingEarlier, setLoadingEarlier] = createSignal(false);
  const [ranOut, setRanOut] = createSignal(false);
  const dedup = (rows: BoardMessageRow[]) => {
    const seen = new Set<string>();
    return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
  };
  const loadEarlier = async () => {
    if (loadingEarlier() || ranOut()) return;
    // The oldest seq already loaded — a durable address only: an
    // all-provisional window has nothing to page below yet.
    const oldest = messages()[0]?.seq;
    if (oldest == null) {
      setRanOut(true);
      return;
    }
    setLoadingEarlier(true);
    try {
      const page = await getBoardChatPage(props.boardId, oldest, CHAT_PAGE);
      setOlder((rows) => [...page, ...rows]);
      // #149 — a fetched older page write-throughs like a live page: the
      // history the user scrolled to stays readable after an offline reload.
      void putChatPage(boardChatIndexKey(props.boardId), messageKey, page, CHAT_INDEX_MAX);
      if (page.length < CHAT_PAGE) setRanOut(true);
    } catch {
      // best effort — the button stays for another try
    } finally {
      setLoadingEarlier(false);
    }
  };
  const messages = () => dedup([...older(), ...engine.view().list]);
  const noMoreEarlier = () =>
    ranOut() ||
    !mayHaveEarlier(
      engine.view().list.filter((row) => row.seq != null).length,
      CHAT_PAGE,
      messages()[0],
    );

  // ── offline cold paint for the loaded history (#149) ─────────────────
  // The engine's newest window comes back through its stream's cached
  // seed; the OLDER pages a session loaded lived only in the `older`
  // signal, so an offline reload lost them. Once the engine's first
  // landing has merged (its seed — cached or live — is what resolves it),
  // the cached rows fill the signal, fill-only: `freshChatRows` skips
  // every row the window already holds, so the window's copy — the one
  // the merge keeps identity-stable and the guards protect — is never
  // shadowed by its cached twin. Once per panel mount; a row the user
  // deletes or edits after the fill updates through the same write-through.
  let historySeeded = false;
  createEffect(
    () => engine.resolved(),
    (ok) => {
      if (!ok || historySeeded) return;
      historySeeded = true;
      void readChatPage<BoardMessageRow>(boardChatIndexKey(props.boardId), messageKey).then(
        (rows) => {
          const known = new Set(engine.view().list.map((row) => row.id));
          const missing = freshChatRows(rows, known);
          if (missing.length > 0) setOlder((prev) => dedup([...missing, ...prev]));
        },
      );
    },
  );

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

  const [draft, setDraft] = createSignal('');
  // #123 — the unsent chat draft persists per board (per device): an
  // access revocation can flip the open board to its 403 face in-frame
  // and unmount this panel mid-typing, and the text must not die with
  // the signal. It is restored the next time the board opens, and
  // removed when it is sent or cleared.
  createEffect(
    () => props.boardId,
    (boardId) => {
      if (boardId) setDraft(loadDraft(`chat:${boardId}`));
    },
  );
  createEffect(
    () => [props.boardId, draft()] as const,
    ([boardId, text]) => {
      if (boardId) saveDraft(`chat:${boardId}`, text);
    },
  );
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
    // An older-page row (#225) lives outside the engine's snapshot —
    // the optimistic swap + the revert target the `older` signal.
    const prev = older().find((row) => row.id === id) ?? null;
    setEditingId(null);
    setEditingKey(null);
    if (prev) {
      const edited = { ...prev, body, edited_at: editedAt };
      setOlder((rows) => rows.map((row) => (row.id === id ? edited : row)));
      // #149 — the edited row persists (the durable echo only re-flows
      // the newest window; the older page's copy would otherwise come
      // back un-edited from the cache).
      putChatRow(messageKey, edited);
    }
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
      send: (resolved) =>
        editBoardMessage(resolved[id] ?? id, body).catch((error) => {
          if (prev) setOlder((rows) => rows.map((row) => (row.id === id ? prev : row)));
          throw error;
        }),
      echo: (durable) =>
        (clientOp !== null
          ? durable.list.some((row) => row.client_op === clientOp && row.body === body)
          : durable.list.some((row) => row.id === id && row.body === body)) ||
        (prev ? older().some((row) => row.id === id && row.body === body) : false),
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
    // An older-page row (#225) lives outside the engine's snapshot —
    // the tombstone + the revert target the `older` signal.
    const prevOlder = older();
    const hadOlder = prevOlder.some((row) => row.id === message.id);
    const tombstone = (row: BoardMessageRow): BoardMessageRow => ({
      ...row,
      body: '',
      deleted_at: at,
      deleted_by: props.myId,
      deleted_as: as.role,
      deleted_as_team_id: as.teamId,
    });
    if (hadOlder) {
      const tombstoned = tombstone(message);
      setOlder((rows) => rows.map((row) => (row.id === message.id ? tombstoned : row)));
      // #149 — the tombstone persists with the row (see the edit path).
      putChatRow(messageKey, tombstoned);
    }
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
      send: (resolved) =>
        deleteBoardMessage(resolved[message.id] ?? message.id).catch((error) => {
          if (hadOlder) setOlder(prevOlder);
          throw error;
        }),
      echo: (durable) =>
        (message.client_op !== null
          ? durable.list.some(
              (row) => row.client_op === message.client_op && Boolean(row.deleted_at),
            )
          : durable.list.some((row) => row.id === message.id && Boolean(row.deleted_at))) ||
        (hadOlder
          ? older().some((row) => row.id === message.id && Boolean(row.deleted_at))
          : false),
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

  return {
    engine,
    messages,
    loadingEarlier,
    noMoreEarlier,
    loadEarlier,
    draft,
    setDraft,
    post,
    canEditMsg,
    canDeleteMsg,
    editingId,
    setEditingId,
    editingKey,
    setEditingKey,
    editDraft,
    setEditDraft,
    confirmId,
    startEdit,
    saveEdit,
    askDelete,
  };
}
