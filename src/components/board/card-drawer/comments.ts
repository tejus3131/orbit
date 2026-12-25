// Extracted from CardDrawer (card #137): the card's comments — the
// live engine, older-pages pagination, the composer's optimistic post,
// and the edit/delete affordances. The hook is called once from the
// drawer so every signal/engine keeps the drawer as its owner (a pure
// move, no behaviour change): state that must survive tab switches
// (drafts, armed deletes, loaded older pages) cannot live in a
// tab-gated panel, whose disposal would reset it.
import { createEffect, createSignal, onCleanup } from 'solid-js';

import { createEngine, type OpSpec } from '../../../lib/sync';
import { loadDraft, saveDraft } from '../../../lib/draft-store';
import {
  addComment,
  boardSeed,
  chatSeq,
  deleteComment,
  editComment,
  getCardComments,
  type CardView,
  type CommentRow,
} from '../../../lib/boards';
import { chatRowKey, mergeChatRows } from '../../../lib/chat-rows';
import { commentsSlice as commentsSliceOver } from '../../../lib/board-slices';
import { cachedStream, cancellable, cancelSignal, type CancelSignal } from '../../../lib/cache';
import { boardTopicArm } from '../../../lib/rt/topic-arm';
import {
  COMMENTS_INDEX_MAX,
  cardCommentsIndexKey,
  commentKey,
  freshChatRows,
  putChatPage,
  putChatRow,
  readChatPage,
} from '../../../lib/chat-cache';
import { COMMENTS_PAGE, mayHaveEarlier } from '../../../lib/earlier';
import { createQueueSurface, parksQueued } from '../../../lib/outbox-authors';
import type { OutboxRecord } from '../../../lib/outbox-store';
import type { BoardOpPayload, CommentCreatedOp } from '../../../lib/board-ops';
import type { CommentBusEvent, CommentOp } from '../comment-bus';
import type { CardDrawerProps } from './types';
import { refusedOffline } from '../../OfflineToast';

export type CommentsSnapshot = { list: CommentRow[] };

export function createCardComments(
  props: CardDrawerProps,
  {
    card,
    cardIdNow,
    checkBlocked,
    showAccessNote,
  }: {
    card: () => CardView | undefined;
    cardIdNow: () => string;
    checkBlocked: (text: string) => void;
    showAccessNote: (text: string) => void;
  },
) {
  // ── comments pagination: latest page first, older on demand ──────────
  const [older, setOlder] = createSignal<CommentRow[]>([]);
  const [loadingEarlier, setLoadingEarlier] = createSignal(false);
  const [ranOut, setRanOut] = createSignal(false);
  const dedup = (rows: CommentRow[]) => {
    const seen = new Set<string>();
    return rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));
  };
  const loadEarlier = async () => {
    const list = comments();
    const oldest = list[0]?.seq;
    if (!oldest) {
      setRanOut(true);
      return;
    }
    setLoadingEarlier(true);
    try {
      const page = await getCardComments(
        cardIdNow(),
        props.clientOp ?? null,
        oldest,
        COMMENTS_PAGE,
      );
      setOlder(dedup([...page, ...older()]));
      // #149 — the fetched older page persists like a live page (the
      // board chat's loadEarlier keeps the same posture).
      void putChatPage(cardCommentsIndexKey(cardIdNow()), commentKey, page, COMMENTS_INDEX_MAX);
      if (page.length < COMMENTS_PAGE) setRanOut(true);
    } catch {
      // best effort — the button stays for another try
    } finally {
      setLoadingEarlier(false);
    }
  };

  // ── live comments: a small engine over the card's comment stream ────
  // Phase 4 (ADR-3): the comments ride the board TOPIC's digest — the
  // drawer adds zero sockets (liveQuery dedupes by name+args). The slice
  // accumulates: the cold page from one fetch (the same query the old
  // producer's first value ran), then the digest's pages replace it as
  // the card's comments change.
  // The slice (lib/board-slices, test-pinned): topic by the BOARD id,
  // digest pages replaced for this card only.
  const commentsTopic = boardSeed;
  // The card's client_op rides along on the cold fetch: the server
  // resolves a mid-provisional (temp) key to the durable card before
  // binding the query.
  const commentsSlice = (cardId: string, signal: CancelSignal) =>
    commentsSliceOver({
      boardId: props.boardId,
      cardId,
      // Card #290 — the topic arm (see messages.ts): the v2 hub in the
      // browser, this file's v1 liveQuery handle for the server render.
      topic: (boardId) => boardTopicArm(boardId, (b) => commentsTopic(b), signal),
      fetchPage: (id) => getCardComments(id, props.clientOp ?? null),
      signal,
    });
  const commentsEngine = createEngine<CommentsSnapshot>({
    // #241 — same lifetime contract as the timeline engine above: the
    // engine cancels on drawer close and card switch; the cascade unwinds
    // the chain and the slice's finally releases this drawer's shared-
    // topic subscription (the board route keeps the channel itself).
    streamSource: (key) => {
      const signal = cancelSignal();
      const stream = cachedStream(
        `card-comments:${key}`,
        () => commentsSlice(key, signal),
        'card-comments-revalidate',
        'card-comments-open',
      );
      return cancellable<CommentsSnapshot>(
        (async function* (): AsyncGenerator<CommentsSnapshot> {
          for await (const list of stream) {
            // #149 — the rows write through under their natural ids
            // (`comment:${id}` + the card's index), the same posture the
            // board chat keeps: an offline drawer paints the thread the
            // device has seen, not just the newest window. Fire-and-forget.
            void putChatPage(cardCommentsIndexKey(key), commentKey, list, COMMENTS_INDEX_MAX);
            yield { list };
          }
        })(),
        () => {
          stream.cancel();
          signal.fire();
        },
      );
    },
    key: () => cardIdNow(),
    empty: { list: [] },
    clone: (snapshot) => ({ list: snapshot.list.slice() }),
    // The shared chat merge (#230): kept rows win, and a kept provisional
    // row swaps to its durable identity when its echo lands mid-follow-up.
    // The row a UI affordance is open on (#230 reopened: an editor with a
    // typed draft, an armed delete) is HELD through the swap — it swaps
    // in place instead of being replaced, so its DOM survives with it.
    merge: (draft, snapshot, keep) => {
      mergeChatRows(draft, snapshot.list, keep, heldCommentKey());
    },
    status: () => commentsTopic.status(props.boardId),
    refresh: async () => ({ list: await getCardComments(cardIdNow(), props.clientOp ?? null) }),
  });

  // ── the durable queue for this panel's posts (#256) ──────────────────
  // A comment survives the drawer closing (and the tab dying): the
  // record enqueues before the dispatch, replays as a pending row when
  // the drawer reopens, and drains under the shared per-user Web Lock —
  // here while the drawer lives, the app-wide drainer otherwise.
  const queue = createQueueSurface({
    engine: commentsEngine,
    userId: () => props.myId,
    // THIS card's comments only: restoring every queued comment on the
    // board showed one card's unsent comment under another. A card made
    // offline is named by its temp id until it lands, and by its create
    // stamp on both sides of that swap.
    owns: (record) => {
      if (record.kind !== 'comment-created' || record.boardId !== props.boardId) return false;
      const payload = record.payload as CommentCreatedOp | null;
      if (!payload) return false;
      return (
        payload.cardId === cardIdNow() ||
        payload.cardId === props.cardId ||
        Boolean(props.clientOp && payload.cardClientOp === props.clientOp)
      );
    },
  });
  /** Rebuild a replayed comment's engine spec from its stored record
   *  (the registry contract: closures are never persisted). */
  const commentSpecFromRecord = (record: OutboxRecord): OpSpec<CommentsSnapshot> | null => {
    const payload = record.payload as CommentCreatedOp | null;
    if (!payload || payload.kind !== 'comment-created') return null;
    return {
      kind: payload.kind,
      guards: [payload.tempId],
      tempIds: [payload.tempId],
      describe: () => 'post your comment',
      apply: (draft) => {
        if (!draft.list.some((row) => row.id === payload.tempId)) {
          draft.list.push({
            id: payload.tempId,
            body: payload.body,
            author: payload.author,
            author_id: payload.authorId,
            avatar_url: payload.avatarUrl,
            created_at: payload.createdAt,
            edited_at: null,
            client_op: payload.clientOp,
          });
          draft.list = [...draft.list].sort(
            (a, b) => chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at),
          );
        }
      },
      send: () =>
        addComment(payload.cardId, payload.body, payload.clientOp, payload.cardClientOp ?? null),
      resolveIds: (durable) => {
        const row = durable.list.find((entry) => entry.client_op === payload.clientOp);
        return row ? { [payload.tempId]: row.id } : {};
      },
      echo: (durable) => durable.list.some((row) => row.client_op === payload.clientOp),
    };
  };
  void queue.rehydrate(commentSpecFromRecord);
  onCleanup(() => queue.dispose());

  const comments = () => dedup([...older(), ...commentsEngine.view().list]);

  // ── offline cold paint for the loaded thread (#149) ──────────────────
  // The same fill-only posture the board chat keeps: once the engine's
  // first landing has merged, the cached rows fill the older-pages signal
  // (never a row the engine's window already holds), so an offline drawer
  // reopens with the whole thread the device has seen — not just the
  // newest window. Keyed per card: the drawer's card switch re-arms the
  // fill, and the read targets the CURRENT card's index, so a stale fill
  // cannot cross cards.
  let seededCard = '';
  createEffect(
    () => [commentsEngine.resolved(), cardIdNow()] as const,
    ([ok, cardId]) => {
      if (!ok || seededCard === cardId) return;
      seededCard = cardId;
      void readChatPage<CommentRow>(cardCommentsIndexKey(cardId), commentKey).then((rows) => {
        const known = new Set(commentsEngine.view().list.map((row) => row.id));
        const missing = freshChatRows(rows, known);
        if (missing.length > 0) setOlder((prev) => dedup([...missing, ...prev]));
      });
    },
  );

  // Relayed comments for THIS card append to the drawer's engine; a
  // relayed failure drops the matching prediction (same op id).
  onCleanup(
    props.onCommentArrived((event) => {
      if (event.type === 'fail') {
        commentsEngine.failRemote(event.opId);
        return;
      }
      const payload = event.payload;
      if (payload.cardId !== cardIdNow()) return;
      commentsEngine.applyRemote(
        {
          kind: payload.kind,
          guards: [payload.tempId],
          tempIds: [payload.tempId],
          apply: (draft) => {
            if (!draft.list.some((row) => row.id === payload.tempId)) {
              draft.list.push({
                id: payload.tempId,
                body: payload.body,
                author: payload.author,
                author_id: payload.authorId,
                avatar_url: payload.avatarUrl,
                created_at: payload.createdAt,
                edited_at: null,
                client_op: payload.clientOp,
              });
              draft.list = [...draft.list].sort(
                (a, b) =>
                  chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at),
              );
            }
          },
          // The author mints the id; this viewer's follow-ups parked on
          // the temp row still need the mapping when the echo retires
          // it here (#230).
          resolveIds: (durable) => {
            const row = durable.list.find((entry) => entry.client_op === payload.clientOp);
            return row ? { [payload.tempId]: row.id } : {};
          },
          echo: (durable) => durable.list.some((row) => row.client_op === payload.clientOp),
        },
        event.opId,
      );
    }),
  );

  const [commentDraft, setCommentDraft] = createSignal('');
  // #123 — the unsent comment draft persists per card (per device): the
  // drawer can unmount mid-typing (an access revocation flips the open
  // board to its 403 face), and the text must survive on the device.
  // One effect owns both directions, keyed on the card's CURRENT id:
  //  * same id (typing, or the restore's own echo) → save as typed;
  //  * id change with a STABLE client_op → the provisional → durable
  //    swap (#230): the same card under a new id — migrate the text;
  //  * id change with a NEW client_op → a different card opened:
  //    restore that card's own stored draft (or empty).
  createEffect(
    () => [cardIdNow(), card()?.client_op ?? null, commentDraft()] as const,
    ([cardId, op, text], prev) => {
      if (!cardId) return;
      // Opening the drawer restores; saving first would wipe the stored text.
      if (!prev) {
        setCommentDraft(loadDraft(`comment:${cardId}`));
        return;
      }
      if (prev[0] === cardId) {
        saveDraft(`comment:${cardId}`, text);
        return;
      }
      if (prev[1] === op && prev[2] === text) {
        saveDraft(`comment:${cardId}`, text); // the swap: migrate
        return;
      }
      setCommentDraft(loadDraft(`comment:${cardId}`));
    },
  );

  const post = () => {
    const body = commentDraft().trim();
    if (!body || refusedOffline()) return;
    setCommentDraft('');
    // ONE relay op id everywhere: the drawer's engine owns the WRITE (the
    // only insert), the board page applies the stats bump under the same
    // id, and a failure reverts both — author and peers — via onCommentFail.
    const relayOpId = crypto.randomUUID();
    const payload: Extract<BoardOpPayload, { kind: 'comment-created' }> = {
      kind: 'comment-created',
      tempId: crypto.randomUUID(),
      cardId: cardIdNow(),
      cardClientOp: props.clientOp ?? null,
      body,
      author: props.myName,
      authorId: props.myId,
      avatarUrl: props.myAvatar,
      createdAt: new Date().toISOString(),
      clientOp: crypto.randomUUID(),
      countBefore: card()?.comment_count ?? 0,
    };
    // #256 — the durable record: the same write, queued before the
    // dispatch so a transport failure parks (never loses the comment).
    // The card's create stamp rides the record so any takeover resolves
    // the card server-side the same way the live send does.
    const record: OutboxRecord = {
      id: crypto.randomUUID(),
      userId: props.myId ?? '',
      boardId: props.boardId,
      kind: payload.kind,
      // The board's count bump has its own op id; a cancel needs it.
      payload: { ...payload, relayOpId },
      enqueuedAt: Date.now(),
      attempts: 0,
      // The plain sentence for the queue panel, captured while the card
      // is in view behind the composer.
      summary: (() => {
        const c = card();
        return c
          ? `Comment on card ${c.number != null ? `#${c.number} ` : ''}“${c.title}”`
          : 'Post your comment';
      })(),
    };
    const tracked = queue.author(record, () =>
      addComment(cardIdNow(), body, payload.clientOp, props.clientOp ?? null).then((ack) => {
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
    // The comment's row applies through THIS engine (guarded until the
    // echo retires it); the card's stats + relay go through the board's.
    commentsEngine.mutate(
      {
        kind: payload.kind,
        guards: [payload.tempId],
        tempIds: [payload.tempId],
        // #121 — literal copy (the comment engines' kinds aren't registry
        // kinds); the card is in view behind the drawer, so name it.
        describe: () => {
          const c = card();
          return c
            ? `comment on card ${c.number != null ? `#${c.number} ` : ''}“${c.title}”`
            : 'post your comment';
        },
        apply: (draft) => {
          draft.list.push({
            id: payload.tempId,
            body: payload.body,
            author: payload.author,
            author_id: payload.authorId,
            avatar_url: payload.avatarUrl,
            created_at: payload.createdAt,
            edited_at: null,
            client_op: payload.clientOp,
          });
          draft.list = [...draft.list].sort(
            (a, b) => chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at),
          );
        },
        // The queue-tracked send: an ACK deletes the record, a transport
        // failure parks (the row stays pending), a refusal fails the op
        // with the record keeping the plain reason.
        send: () =>
          tracked.send().catch((error) => {
            // A park keeps the prediction (the comment is still queued);
            // only a true failure reverts the stats bump on author and
            // peers.
            if (!parksQueued(error)) props.onCommentFail(relayOpId);
            throw error;
          }),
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
          const row = durable.list.find((entry) => entry.client_op === payload.clientOp);
          return row ? { [payload.tempId]: row.id } : {};
        },
        echo: (durable) => durable.list.some((row) => row.client_op === payload.clientOp),
      },
      record.id,
    );
    props.onPostComment(payload, relayOpId);
    checkBlocked(body);
  };

  // ── edit + delete (0057): EDIT is the author's alone. DELETE is
  // role-scoped — author, workspace owners/admins, and team admins of a
  // team with edit access to this board. Older pages live outside the
  // engine's snapshot (loadEarlier keeps them in the `older` signal), so
  // those rows are applied + reverted there.
  const canEditComment = (comment: CommentRow) =>
    props.canEdit && !comment.deleted_at && comment.author_id === props.myId;
  const canDeleteComment = (comment: CommentRow) =>
    props.canEdit &&
    !comment.deleted_at &&
    (comment.author_id === props.myId || Boolean(props.myWsRole) || Boolean(props.myTeamAdmin));
  /** The role this viewer deletes under (optimistic tombstone stamp; the
   *  RPC's value wins on echo). */
  const deleteAsFor = (
    comment: CommentRow,
  ): {
    role: 'author' | 'owner' | 'admin' | 'team_admin';
    teamId: string | null;
  } => {
    if (comment.author_id === props.myId) return { role: 'author', teamId: null };
    if (props.myWsRole) return { role: props.myWsRole, teamId: null };
    return { role: 'team_admin', teamId: props.myTeamAdmin?.teamId ?? null };
  };
  const [editingCommentId, setEditingCommentId] = createSignal<string | null>(null);
  // The open editor's stable address (#230 reopened): the row's
  // chatRowKey, which the provisional→durable id swap leaves untouched.
  // The render gate compares THIS, never editingCommentId — the id goes
  // stale mid-edit when the swap rewrites it.
  const [commentEditKey, setCommentEditKey] = createSignal<string | null>(null);
  const [commentEditDraft, setCommentEditDraft] = createSignal('');
  // The armed delete's address: a chatRowKey for the same reason (#230
  // reopened) — an id-addressed confirm silently disarms at the swap.
  const [confirmCommentId, setConfirmCommentId] = createSignal<string | null>(null);
  let confirmCommentTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(confirmCommentTimer));

  let commentEditOriginal = '';
  // The row's client_op at editor-open time (#230): the identity that
  // survives the provisional→durable id swap while the editor is open —
  // the id it captured can go stale mid-edit.
  let commentEditClientOp: string | null = null;
  const startCommentEdit = (comment: CommentRow) => {
    setEditingCommentId(comment.id);
    setCommentEditKey(chatRowKey(comment));
    setCommentEditDraft(comment.body);
    commentEditOriginal = comment.body;
    commentEditClientOp = comment.client_op;
  };
  /** #230 reopened — the key of the row a surface is interacting with:
   *  the merge holds it through the identity swap (in place, DOM and
   *  focus intact) so the editor or armed delete outlives it. */
  const heldCommentKey = () => commentEditKey() ?? confirmCommentId();
  /** Optimistic edit: the bubble swaps instantly, the guard holds until
   *  the live echo carries the new body (or the older-page row shows it).
   *  An unchanged body closes the editor without stamping an edit. A
   *  just-posted row still carries its provisional id: the op queues
   *  behind the create (awaits) and sends the durable id the create
   *  resolved (#230) — never the provisional one. */
  const saveCommentEdit = () => {
    const id = editingCommentId();
    const body = commentEditDraft().trim();
    if (!id || !body) return;
    if (body === commentEditOriginal) {
      setEditingCommentId(null);
      setCommentEditKey(null);
      return;
    }
    if (refusedOffline()) return;
    const clientOp = commentEditClientOp;
    const editedAt = new Date().toISOString();
    const prev = older().find((row) => row.id === id) ?? null;
    setEditingCommentId(null);
    setCommentEditKey(null);
    if (prev) {
      const edited = { ...prev, body, edited_at: editedAt };
      setOlder((rows) => rows.map((row) => (row.id === id ? edited : row)));
      // #149 — the edited row persists (the durable echo only re-flows
      // the newest window; the older page's cached copy would otherwise
      // come back un-edited).
      putChatRow(commentKey, edited);
    }
    commentsEngine.mutate({
      kind: 'comment-edited',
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
        editComment(resolved[id] ?? id, body).catch((error) => {
          if (prev) {
            setOlder((rows) =>
              rows.map((row) =>
                row.id === id ? { ...row, body: prev.body, edited_at: prev.edited_at } : row,
              ),
            );
          }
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
   *  it, in what role) — in the engine's list AND the older-pages list;
   *  the guard holds until the echo carries the server-stamped trail. A
   *  just-posted row still carries its provisional id: the op queues
   *  behind the create (awaits) and sends the durable id the create
   *  resolved (#230). */
  const removeComment = (comment: CommentRow) => {
    if (refusedOffline()) return;
    const as = deleteAsFor(comment);
    const at = new Date().toISOString();
    const prevOlder = older();
    const hadOlder = prevOlder.some((row) => row.id === comment.id);
    const tombstone = (row: CommentRow): CommentRow => ({
      ...row,
      body: '',
      deleted_at: at,
      deleted_by: props.myId,
      deleted_as: as.role,
      deleted_as_team_id: as.teamId,
    });
    if (hadOlder) {
      const tombstoned = tombstone(comment);
      setOlder((rows) => rows.map((row) => (row.id === comment.id ? tombstoned : row)));
      // #149 — the tombstone persists with the row (see the edit path).
      putChatRow(commentKey, tombstoned);
    }
    commentsEngine.mutate({
      kind: 'comment-deleted',
      guards: [comment.id],
      awaits: [comment.id],
      describe: () => 'delete that comment',
      apply: (draft) => {
        const row = draft.list.find(
          (entry) =>
            entry.id === comment.id ||
            (comment.client_op !== null && entry.client_op === comment.client_op),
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
        deleteComment(resolved[comment.id] ?? comment.id).catch((error) => {
          if (hadOlder) setOlder(prevOlder);
          throw error;
        }),
      echo: (durable) =>
        (comment.client_op !== null
          ? durable.list.some(
              (row) => row.client_op === comment.client_op && Boolean(row.deleted_at),
            )
          : durable.list.some((row) => row.id === comment.id && Boolean(row.deleted_at))) ||
        (hadOlder
          ? older().some((row) => row.id === comment.id && Boolean(row.deleted_at))
          : false),
    });
  };
  /** Two-step delete: the first click arms ("Delete?"), the second fires.
   *  The armed state is keyed by chatRowKey (#230 reopened): a confirm
   *  armed on a provisional row stays armed across the id swap. */
  const askDeleteComment = (comment: CommentRow) => {
    if (confirmCommentId() === chatRowKey(comment)) {
      clearTimeout(confirmCommentTimer);
      setConfirmCommentId(null);
      removeComment(comment);
    } else {
      setConfirmCommentId(chatRowKey(comment));
      clearTimeout(confirmCommentTimer);
      confirmCommentTimer = setTimeout(() => setConfirmCommentId(null), 3000);
    }
  };

  return {
    comments,
    loadingEarlier,
    noMoreEarlier: () =>
      ranOut() ||
      !mayHaveEarlier(
        commentsEngine.view().list.filter((row) => row.seq != null).length,
        COMMENTS_PAGE,
        comments()[0],
      ),
    loadEarlier,
    commentsEngine,
    commentDraft,
    setCommentDraft,
    post,
    canEditComment,
    canDeleteComment,
    startCommentEdit,
    saveCommentEdit,
    askDeleteComment,
    confirmCommentId,
    commentEditKey,
    setEditingCommentId,
    setCommentEditKey,
    commentEditDraft,
    setCommentEditDraft,
  };
}
