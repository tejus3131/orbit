// The boards module's live producers: per-viewer `live()` generators that
// first yield the current snapshot, then a fresh one each time the
// database says something changed. `live()` gives each connected viewer
// their own producer running under their own request event, so the
// Supabase realtime subscriptions carry the caller's JWT — and Postgres
// RLS filters exactly the rows that caller is allowed to see.
import { getRequestEvent } from '@solidjs/web';
import { live } from '@solidjs/web/server-functions';

import { applyFold, planFold, type FoldEvent, type TagRow } from '../board-fold';
import { dashboardBindings, scopeAfterWake } from '../realtime-scopes';
import { createSupabaseRequestClient } from '../../server/supabase';
import { captureSyncResync } from '../telemetry';
import { requireUser as requireLocalUser } from '../require-user';
import { AuthRequiredError } from '../auth-required';
import { assertId } from './helpers';
import { boardChatSnapshot } from './chat';
import { boardsSnapshot, fetchCardViews, snapshot } from './read';
import type { BoardsSnapshot } from './read';
import type { BoardMessageRow } from './chat';
import type { CommentRow } from './comments';
import type { CardEventRow } from './events';
import type { BoardSnapshot, BoardSummary, ListRow } from './types';

/**
 * The board TOPIC's composite (phase 4, ADR-3): one channel, one
 * producer, every board-scoped surface. The liveQuery layer dedupes the
 * connection per key — the board engine and the chat engine (and later
 * the drawer surfaces) all consume THIS stream as their slice source,
 * one socket per viewer per board.
 */
export type BoardTopicSnapshot = BoardSnapshot & {
  /** The board chat's latest page (the old boardChatStream slice). */
  chat: BoardMessageRow[];
  /**
   * The burst's comment pages: every card whose comments changed, its
   * latest 30 (the drawer page shape). Burst-scoped, not cumulative —
   * the client projections keep their own accumulated page. Cards from
   * other boards (the card-side channel hears them) never enter.
   */
  commentPages: Record<string, CommentRow[]>;
  /**
   * The burst's new event rows, decoded from the payload — rows ship
   * (ADR-3), no re-query. Append-only log: INSERT is the whole story.
   * card_id rides along (the channel is board-scoped, the client slice
   * is per-card).
   */
  newEvents: Array<CardEventRow & { card_id: string | null }>;
};

/**
 * The user's boards as a live source: the first yield is the current list,
 * and every board row change (teammates creating, renaming, deleting)
 * re-emits. Same contract as boardStream — per-viewer producer, caller's
 * JWT, RLS filters rows.
 *
 * Every binding is scoped (card #126, L1 rule 3): workspace-shaped rows
 * filter on the viewer's workspaces (the dashboard lists them all and
 * re-filters client-side, so switching is instant), membership rows on
 * the viewer's own user id. Bindings are fixed at subscribe time, so
 * after every wake the producer re-reads the workspace set and rebuilds
 * the channel when it changed — the viewer's own membership binding is
 * what fires on the join/leave, and the re-snapshot that follows runs on
 * the new set.
 */
export const boardsStream = live(async function* (): AsyncGenerator<BoardsSnapshot> {
  'use server';
  const supabase = createSupabaseRequestClient();

  // Session must be resident before subscribing (the boardStream lesson):
  // the local gate's getClaims loads it from the cookies — no Auth round
  // trip on the dashboard's hot path. Null here is a POSITIVE refusal
  // only (#251): the gate throws transient errors itself, so an offline
  // visitor keeps reconnecting instead of bouncing to sign-in.
  const user = await requireLocalUser(supabase);
  // AuthRequiredError (safe-marked) — a bare Error used to arrive at the
  // browser as a sanitized 500, so the expired-session deep link rendered
  // an empty read-only board instead of the 401 face + sign-in bounce
  // (#251). SSR renders the 401 page; the client boundary redirects to
  // sign-in with the return path.
  if (!user) throw new AuthRequiredError();

  const userId = user.id;
  const myWorkspaceIds = async (): Promise<string[]> => {
    const { data, error } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', userId);
    // Throwing — not `data ?? []` — is the contract: an error on the
    // first read fails the stream loudly, and an error on a wake keeps
    // the previous scope (scopeAfterWake). Either way a transient
    // failure must never rebuild the channel with NO workspace
    // bindings, which would silently blind the dashboard.
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => row.workspace_id as string);
  };

  const control = producerControls();

  let scopeIds = await myWorkspaceIds();
  const subscribe = (workspaceIds: string[]) => {
    const bindings = dashboardBindings(userId, workspaceIds);
    let channel = supabase.channel('boards:all');
    for (const binding of bindings) {
      channel = channel.on(
        'postgres_changes',
        { event: binding.event, schema: 'public', table: binding.table, filter: binding.filter },
        control.onChanged,
      );
    }
    // See boardStream: a rejected binding surfaces only as a `system`
    // error after the join reply. Log it loudly.
    channel
      .on('system', {}, (payload: { status?: string; message?: string }) => {
        if (payload?.status === 'error') {
          console.error('[boardsStream] realtime system error:', payload.message);
        }
      })
      .subscribe((status, err) => {
        if (err) console.error('boardsStream channel error:', err);
        if (status === 'CHANNEL_ERROR') console.error('boardsStream channel error status');
        if (status === 'TIMED_OUT') console.error('boardsStream channel timed out');
      });
    return channel;
  };
  let channel = subscribe(scopeIds);

  try {
    yield await boardsSnapshot(supabase);
    console.log('[boardsStream] first value yielded (wire)');
    while (true) {
      if (!control.pending) {
        await new Promise<void>((resolve) => {
          control.wake = resolve;
        });
      }
      if (control.dead) return; // client went away — drop the channel
      control.pending = false;
      await new Promise((resolve) => setTimeout(resolve, 120));
      if (!control.pending) {
        // A wake on the viewer's own membership row can have changed
        // their workspace set (joined, left, removed): bindings are
        // fixed at subscribe time, so rebuild before re-reading. A
        // failed re-read keeps the previous scope — never an empty
        // rebuild.
        const next = await scopeAfterWake(scopeIds, myWorkspaceIds());
        const changed =
          next.length !== scopeIds.length || next.some((id) => !scopeIds.includes(id));
        if (changed) {
          await supabase.removeChannel(channel);
          scopeIds = next;
          channel = subscribe(scopeIds);
        }
        console.log('[boardsStream] change detected — re-snapshotting');
        yield await boardsSnapshot(supabase);
      }
    }
  } finally {
    await supabase.removeChannel(channel);
  }
});

/**
 * Wake handoff + disconnect wiring shared by the live producers. The
 * loop sleeps until `onChanged` pings it (a database change, or the
 * transport's death); `dead` ends the loop so the caller's `finally`
 * releases the realtime channel — without it a producer whose consumer
 * vanished would hold the channel (and its socket) forever.
 */
export function producerControls() {
  const control = {
    wake: undefined as (() => void) | undefined,
    pending: false,
    dead: false,
    onChanged: () => {
      control.pending = true;
      if (control.wake) {
        const w = control.wake;
        control.wake = undefined;
        w();
      }
    },
  };
  // The platform Request's abort signal fires when the client disconnects
  // (Workers cancels streams); some dev middleware never aborts, in which
  // case this is inert and the socket idles out on its own.
  const signal = getRequestEvent()?.request.signal;
  signal?.addEventListener('abort', () => {
    control.dead = true;
    control.onChanged();
  });
  return control;
}

/**
 * The board as a live source. The contract: every connection first yields
 * the current snapshot, then yields a fresh one each time the database
 * says something changed. If the connection drops, `live()` reconnects
 * and this generator starts over — first value current, never behind.
 */
export const boardStream = live(async function* (
  boardId: string,
): AsyncGenerator<BoardTopicSnapshot> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(boardId, 'board id');

  // The realtime socket signs on with the caller's token, and the
  // request-scoped client loads its session lazily from cookies — so the
  // session must be resident BEFORE the channel connects, or the socket
  // joins anonymously and RLS silently filters every event to nothing.
  // The local gate makes it resident (getClaims loads the session) while
  // skipping the Auth round trip on every board open.
  const user = await requireLocalUser(supabase);
  // Null is a POSITIVE refusal only (#251): offline and other unanswered
  // asks throw transient errors from the gate, so a dead network can
  // never bounce a live visitor to sign-in. The safe-marked class makes
  // SSR render the 401 page and the client boundary redirect to sign-in
  // with this board as the return path — the expired-session deep link
  // lands where the visitor can actually recover it.
  if (!user) throw new AuthRequiredError();

  // The board's workspace scopes the `tags` subscription (ADR-3 — phase 2):
  // Supabase bindings are fixed at subscribe time, so one tiny row read
  // precedes the channel build. RLS makes this null for access-less
  // callers (the snapshot below reports `denied` either way).
  const { data: scopeRow } = await supabase
    .from('boards')
    .select('workspace_id')
    .eq('id', id)
    .maybeSingle();
  const tagScopeId = scopeRow?.workspace_id ?? null;

  // Change notifications coalesced through a tiny promise handoff: the
  // loop sleeps until a postgres_changes event pings it.
  const control = producerControls();

  // The fold (Phase 2b): events land as FoldEvents, the loop debounces a
  // burst and folds it into the in-memory snapshot instead of re-querying
  // the board — no database work on the hot path, echoes land in the
  // debounce window. A card-tag ATTACH lands raw — its tag name resolves
  // at plan time against the vocabulary below, so the fold stays pure.
  type RawFoldEvent = FoldEvent | { kind: 'card-tag-attach-raw'; cardId: string; tagId: string };
  const batch: RawFoldEvent[] = [];
  const push = (event: RawFoldEvent) => {
    batch.push(event);
    control.onChanged();
  };
  /** How many folded batches pass before a periodic full re-sync — the
   *  drift bound for missed events (net four with the client's durable
   *  poll, the resync events, and reconnect snapshots). */
  const RESYNC_EVERY_BATCHES = 20;
  let batches = 0;

  let channel = supabase
    .channel(`board:${id}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'lists', filter: `board_id=eq.${id}` },
      (payload: { eventType: string; new: unknown; old: { id?: string } }) => {
        if (payload.eventType === 'DELETE')
          push({ kind: 'list-delete', id: String(payload.old?.id) });
        else {
          // #268: the delete is an UPDATE that marks the row, and the
          // marked row no longer passes the lists SELECT policy — the
          // channel is normally not shown it at all (the 'list.deleted'
          // events row below is the signal that arrives). If a payload
          // does land here, it must HIDE the list, never upsert the
          // deleted row back into the view.
          const row = payload.new as ListRow | null;
          if (row?.deleted_at) push({ kind: 'list-hide', id: String(row.id) });
          else push({ kind: 'list-upsert', row: row as ListRow });
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'cards', filter: `board_id=eq.${id}` },
      (payload: { eventType: string; new: { id?: string }; old: { id?: string } }) => {
        if (payload.eventType === 'DELETE')
          push({ kind: 'card-delete', id: String(payload.old?.id) });
        else push({ kind: 'card-touch', id: String(payload.new?.id) });
      },
    )
    // Per-board access overrides matter here too: a view→edit change
    // re-shapes what RLS lets this caller see.
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'board_access', filter: `board_id=eq.${id}` },
      () => push({ kind: 'resync', trigger: 'access' }),
    )
    // Team grants reach this board the same way (a team this viewer is in
    // gains access → the page flips live).
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'board_team_access', filter: `board_id=eq.${id}` },
      () => push({ kind: 'resync', trigger: 'access' }),
    )
    // Team membership is the viewer's own row (card #126): only MY
    // join/leave can flip my access to this board (the snapshot reads
    // nothing that other people's team rows shape — RLS scopes every
    // read to the caller). The old binding heard every team_members
    // row in the project and resynced every open board on each one.
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'team_members', filter: `user_id=eq.${user.id}` },
      () => push({ kind: 'resync', trigger: 'access' }),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'boards', filter: `id=eq.${id}` },
      (payload: { new: unknown }) => {
        // A DELETE carries no `new` row — nothing to fold. The cascade's
        // list/card deletes still fold (emptying the view), so without
        // this the page sits on a vanished board until the 20s poll
        // flips it to denied. A full re-snapshot answers in ~80ms.
        if (!payload.new) {
          push({ kind: 'resync', trigger: 'board-delete' });
          return;
        }
        push({ kind: 'board-row', row: payload.new as BoardSummary });
      },
    )
    // Assignments ship their join rows (ADR-3 — phase 2): user ids fold
    // directly — nothing to resolve, no card fetch. The join row carries
    // its card's board (0095's board_id), so the binding scopes to this
    // board; the unassign DELETE evaluates the filter because
    // card_assignees is REPLICA IDENTITY FULL (#232's class otherwise).
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'card_assignees', filter: `board_id=eq.${id}` },
      (payload: {
        eventType: string;
        new: { card_id?: string; user_id?: string } | null;
        old: { card_id?: string; user_id?: string } | null;
      }) => {
        const row = payload.new ?? payload.old;
        const cardId = String(row?.card_id ?? '');
        const userId = String(row?.user_id ?? '');
        if (!cardId || !userId) return; // a malformed payload — nothing to fold
        push({
          kind: 'card-assignee-set',
          cardId,
          userId,
          assigned: payload.eventType !== 'DELETE',
        });
      },
    )
    // Tag links ship their join rows too (ADR-3 — phase 2). The attach's
    // tag NAME is not in the payload: it lands raw and resolves at plan
    // time against the stream's vocabulary (seeded by the first
    // snapshot, kept current by tag-upserts) — an unresolvable attach
    // degrades to one card fetch, never a guess. Scoped to this board by
    // the join row's board_id (0095); the untag DELETE evaluates the
    // filter because card_tags is REPLICA IDENTITY FULL.
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'card_tags', filter: `board_id=eq.${id}` },
      (payload: {
        eventType: string;
        new: { card_id?: string; tag_id?: string } | null;
        old: { card_id?: string; tag_id?: string } | null;
      }) => {
        const row = payload.new ?? payload.old;
        const cardId = String(row?.card_id ?? '');
        const tagId = String(row?.tag_id ?? '');
        if (!cardId || !tagId) return; // a malformed payload — nothing to fold
        if (payload.eventType === 'DELETE') push({ kind: 'card-tag-detach', cardId, tagId });
        else push({ kind: 'card-tag-attach-raw', cardId, tagId });
      },
    );

  // The workspace's tag VOCABULARY rides scoped row events (ADR-3,
  // phase 2): a rename folds into the chips' embedded names in memory —
  // zero queries, no re-snapshot. A board with no workspace to scope by
  // (a denied viewer's read, or a legacy pre-workspace row) binds
  // nothing: there is no honest filter for it, and the unfiltered
  // fallback it used to open RLS-checked every tag change in the
  // project against this viewer. Vocabulary drift there is bounded by
  // the periodic re-sync, the client's durable poll and the reconnect
  // (a viewer whose access flips hears scoped events from then on).
  if (tagScopeId) {
    channel = channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'tags', filter: `workspace_id=eq.${tagScopeId}` },
      (payload: { new: unknown }) => {
        // Tags are never deleted — the 0067 trigger blocks it; upserts only.
        if (payload.new) push({ kind: 'tag-upsert', row: payload.new as TagRow });
      },
    );
  }
  /** The burst's touched comment cards (its pages re-fetch). */
  const commentCards = new Set<string>();
  /** The burst's new event rows, decoded from the payloads. */
  const eventBatch: Array<CardEventRow & { card_id: string | null }> = [];

  channel
    // The comments ride the TOPIC (phase 4), scoped to this board by
    // the row's board_id (0095). A comment DELETE is a purge cascade
    // behind its card — and the cards binding (REPLICA IDENTITY FULL
    // since 0001) carries that card's own DELETE — so a redundant
    // comment DELETE, dropped at card_comments' DEFAULT identity (the
    // old record is only the PK), buys nothing. INSERTs and the soft
    // deleted_at UPDATE always carry the new row.
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'card_comments', filter: `board_id=eq.${id}` },
      (payload: { new: { card_id?: string } | null; old: { card_id?: string } | null }) => {
        const cardId = (payload.new ?? payload.old)?.card_id;
        if (cardId) {
          commentCards.add(String(cardId));
          control.onChanged();
        }
      },
    )
    // The events log rides the topic too (board-scoped — the log carries
    // board_id): every mutation's event is the timeline's live row.
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'events', filter: `board_id=eq.${id}` },
      (payload: { new: unknown }) => {
        const row = payload.new as {
          id: number;
          kind: string;
          detail: Record<string, unknown> | null;
          actor_id: string | null;
          card_id: string | null;
          entity_id?: string | null;
          created_at: string;
          agent: boolean | null;
        } | null;
        if (row) {
          eventBatch.push({
            id: Number(row.id),
            kind: row.kind,
            detail: (row.detail ?? {}) as Record<string, unknown>,
            actor_id: row.actor_id,
            card_id: row.card_id ?? null,
            created_at: row.created_at,
            agent: row.agent ?? false,
          });
          // #268: deleting a list is an UPDATE that hides the row, so
          // the lists channel never carries it (Realtime checks the
          // NEW record against RLS). The op's 'list.deleted' trail row
          // IS delivered — it rides this channel — and folds the hide
          // in memory: an already-open board drops the list without a
          // refresh, while its resolved cards stay in the view.
          if (row.kind === 'list.deleted' && row.entity_id) {
            push({ kind: 'list-hide', id: String(row.entity_id) });
          } else {
            control.onChanged();
          }
        }
      },
    )
    // The board chat rides the TOPIC (phase 4): its messages bind here
    // and the composite carries the chat page — the chat panel consumes
    // a slice of this stream instead of its own producer+socket.
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'board_messages', filter: `board_id=eq.${id}` },
      () => {
        chatDirty = true;
        control.onChanged();
      },
    )
    // Comment stats are counters now (ADR-7, migration 0074): the
    // maintenance trigger's UPDATE IS the event — the badge folds in O(1)
    // with no card fetch, for every writer (agents and API included, they
    // all bump the trigger). Scoped by the counter row's board_id (0095):
    // INSERTs and UPDATEs carry the new row, and the only DELETEs are
    // cascades behind the card, which the cards binding already carries
    // — so nothing is needed from a DELETE's old record (DEFAULT
    // identity keeps it at the PK, and that is fine here).
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'card_counters', filter: `board_id=eq.${id}` },
      (payload: {
        new: { card_id?: string; comment_count?: number; last_comment_at?: string | null } | null;
      }) => {
        const row = payload.new;
        if (!row?.card_id || row.comment_count === undefined) return;
        push({
          kind: 'card-counter',
          cardId: String(row.card_id),
          commentCount: Number(row.comment_count),
          lastCommentAt: row.last_comment_at ?? null,
        });
      },
    )
    // The exact per-board revision (migration 0032) rides every change.
    // A DELETE carries no `new` (and would push a bogus 0) — skip it; the
    // boards handler's resync owns board deletion.
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'board_revisions', filter: `board_id=eq.${id}` },
      (payload: { new: { revision?: number } }) => {
        if (payload.new?.revision !== undefined) {
          push({ kind: 'revision', value: Number(payload.new.revision) });
        }
      },
    )
    // A rejected postgres_changes binding (a table missing from the
    // supabase_realtime publication, for one) arrives as a `system` error
    // AFTER the join reply — the channel still reports SUBSCRIBED and no
    // events ever flow. Log it loudly: it's invisible anywhere else.
    .on('system', {}, (payload: { status?: string; message?: string }) => {
      if (payload?.status === 'error') {
        console.error('[boardStream] realtime system error:', payload.message);
      }
    })
    .subscribe((status, err) => {
      // Observability: connection problems surface in dev logs and Workers
      // observability instead of failing silently.
      if (err) console.error('boardStream channel error:', err);
      if (status === 'CHANNEL_ERROR') console.error('boardStream channel error status');
      if (status === 'TIMED_OUT') console.error('boardStream channel timed out');
    });

  /** The tag vocabulary this stream keeps for join-row resolution
   *  (ADR-3): seeded by every full snapshot's chips, kept current by
   *  tag-upsert events as they fold. Attach events resolve against it
   *  at plan time — by then the whole debounced burst has arrived, so a
   *  tag created and linked in the same window resolves together. */
  const tagNames = new Map<string, string>();
  const seedVocabulary = (value: BoardSnapshot) => {
    for (const card of value.cards) for (const tag of card.tags) tagNames.set(tag.id, tag.name);
  };

  /** The chat slice's dirty flag: refetched only when its table
   *  changed, so board bursts don't re-read chat pages. */
  let chatDirty = true;

  /**
   * The burst's digest: the touched cards' latest comment pages (this
   * board's cards only — the unfiltered channel hears other boards) and
   * the batched new event rows. Empty digests cost no query.
   */
  const buildDigest = async (
    board: BoardSnapshot,
  ): Promise<Pick<BoardTopicSnapshot, 'commentPages' | 'newEvents'>> => {
    const newEvents = eventBatch.splice(0, eventBatch.length);
    const mine = new Set(board.cards.map((card) => card.id));
    const cards = [...commentCards].filter((cardId) => mine.has(cardId));
    commentCards.clear();
    const commentPages: Record<string, CommentRow[]> = {};
    // PER CARD, one query each — seq is allocated per card (0035/0036), so
    // a single cross-card query would order incomparables and a global
    // limit could hand one card all 30·N rows and another none (its
    // drawer page would blank until the next burst). Bursts touch one,
    // rarely two cards; N small queries is the exact shape the old
    // per-card producer ran.
    for (const cardId of cards) {
      const { data, error } = await supabase
        .from('card_comments')
        .select(
          'id, body, created_at, edited_at, deleted_at, deleted_by, deleted_as, deleted_as_team_id, seq, client_op, user_id, agent, profiles!card_comments_user_id_fkey(display_name, avatar_url)',
        )
        .eq('card_id', cardId)
        .order('seq', { ascending: false })
        .limit(30);
      if (error) throw new Error(error.message);
      type Raw = {
        id: string;
        body: string;
        created_at: string;
        edited_at: string | null;
        deleted_at: string | null;
        deleted_by: string | null;
        deleted_as: string | null;
        deleted_as_team_id: string | null;
        seq: number;
        client_op: string | null;
        user_id: string;
        agent: boolean | null;
        profiles: { display_name: string | null; avatar_url: string | null } | null;
      };
      commentPages[cardId] = ((data ?? []) as unknown as Raw[])
        .slice()
        .reverse()
        .map((row) => ({
          id: row.id,
          body: row.deleted_at ? '' : row.body,
          created_at: row.created_at,
          edited_at: row.edited_at,
          deleted_at: row.deleted_at,
          deleted_by: row.deleted_by,
          deleted_as: (row.deleted_as as CommentRow['deleted_as']) ?? null,
          deleted_as_team_id: row.deleted_as_team_id,
          seq: row.seq,
          client_op: row.client_op,
          agent: row.agent ?? false,
          author_id: row.user_id ?? null,
          avatar_url: row.profiles?.avatar_url ?? null,
          author: row.profiles?.display_name ?? 'Someone',
        }));
    }
    return { commentPages, newEvents };
  };

  try {
    // Current value first — the reconnect contract.
    let current: BoardTopicSnapshot = {
      ...(await snapshot(supabase, id)),
      chat: await boardChatSnapshot(supabase, id),
      commentPages: {},
      newEvents: [],
    };
    seedVocabulary(current);
    yield current;
    while (true) {
      if (!control.pending) {
        await new Promise<void>((resolve) => {
          control.wake = resolve;
        });
      }
      if (control.dead) return; // viewer went away — drop the channel
      control.pending = false;
      // Debounce bursts: one fold for a flurry of changes.
      await new Promise((resolve) => setTimeout(resolve, 80));
      if (!control.pending) {
        const raw = batch.splice(0, batch.length);
        // The burst's tag-upserts feed the vocabulary BEFORE attaches
        // resolve: the whole debounced burst has arrived by now, so a tag
        // created and linked in the same window resolves together — no
        // needless card fetch for it.
        for (const event of raw) {
          if (event.kind === 'tag-upsert') tagNames.set(event.row.id, event.row.name);
        }
        // An attach whose name is STILL unknown after that (a race this
        // stream never saw) degrades to a card-touch — one card fetch,
        // never a guessed chip name.
        const events: FoldEvent[] = raw.map((event) => {
          if (event.kind !== 'card-tag-attach-raw') return event;
          const name = tagNames.get(event.tagId);
          return name
            ? {
                kind: 'card-tag-attach',
                cardId: event.cardId,
                tag: { id: event.tagId, name },
              }
            : { kind: 'card-touch', id: event.cardId };
        });
        const plan = planFold(events);
        // Visibility-shaping changes (and the periodic drift bound) fold
        // to a full re-snapshot; everything else applies in memory.
        if (plan.resync || ++batches % RESYNC_EVERY_BATCHES === 0) {
          console.log(
            `[boardStream ${id.slice(0, 8)}] ${plan.resync ? 'visibility change' : 'periodic re-sync'} — re-snapshotting`,
          );
          // The taxonomy's sync_resync sample: rare by definition, so
          // one event per resync is inside the event budget — and a spike
          // (by trigger) is the canonical test failing in prod.
          const resyncStartedAt = Date.now();
          const resyncTrigger = plan.resync ? (plan.resyncTrigger ?? 'access') : 'periodic';
          // A full re-snapshot flushes the digest with it. The fresh truth
          // is the BOARD slice — the drawer's per-card pages are NOT part
          // of it, so any rows the batched digests would have carried
          // converge on the client engines' durable poll (~20s) instead.
          // Bounded, rare (visibility changes + the periodic bound), and
          // accepted: re-snapshotting every open drawer's card is a far
          // worse trade.
          eventBatch.splice(0, eventBatch.length);
          commentCards.clear();
          current = {
            ...(await snapshot(supabase, id)),
            chat: await boardChatSnapshot(supabase, id),
            commentPages: {},
            newEvents: [],
          };
          seedVocabulary(current);
          captureSyncResync({ trigger: resyncTrigger, ms: Date.now() - resyncStartedAt });
        } else {
          const views = await fetchCardViews(supabase, id, plan.cardTouches);
          const next: BoardTopicSnapshot = {
            ...current,
            lists: current.lists.slice(),
            cards: current.cards.slice(),
          };
          if (applyFold(next, plan, views)) {
            current = {
              ...(await snapshot(supabase, id)),
              chat: await boardChatSnapshot(supabase, id),
              commentPages: {},
              newEvents: [],
            };
            seedVocabulary(current);
          } else {
            // The fold changed the board slice; the chat slice re-reads
            // only when its own table fired (chat messages don't ride
            // the fold — edits/tombstones are page-shaped).
            if (chatDirty) {
              next.chat = await boardChatSnapshot(supabase, id);
              chatDirty = false;
            } else {
              next.chat = current.chat;
            }
            Object.assign(next, await buildDigest(next));
            current = next;
          }
          console.log(
            `[boardStream ${id.slice(0, 8)}] folded ${events.length} events — ${plan.cardTouches.size} card fetch, ${plan.cardDeletes.size} delete`,
          );
        }
        yield current;
      }
      // A change that landed mid-fold leaves `pending` set and the loop
      // takes another turn immediately.
    }
  } finally {
    // The viewer disconnected (or the generator was rejected): close the
    // Supabase channel so the realtime connection doesn't leak.
    void supabase.removeChannel(channel);
  }
});
