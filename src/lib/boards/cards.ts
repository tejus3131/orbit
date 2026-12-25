// Card mutations: create, update, tags, resolve/unresolve, move. The
// client_op provisional-create stamps (0012) ride every create so the
// sync engine's echo retires the op; a card opened mid-provisional is
// resolved to its durable row inside the op.
import { createSupabaseRequestClient } from '../../server/supabase';
import { pushNotifications, type NewNotification } from '../../server/notify';
import type { NewCardExtra } from '../board-ops';
import type { CardMark } from '../card-links';
import { orbitFromPostgrest } from '../errors/catalogue';
import { assertId, cleanText, requireUser } from './helpers';

/** The op returns the loud notification rows it just inserted (new
 *  assignments, description mentions); the push fan-out delivers the
 *  OS-level push the app always sent. The edge function serialises
 *  only "data", so agents never see the key. */
async function pushRows(result: unknown): Promise<void> {
  const rows = ((result as { notifications?: unknown } | null)?.notifications ?? []) as {
    user_id: string;
    kind: string;
    card_id: string | null;
    board_id: string | null;
    actor_id: string | null;
    body: string | null;
    href?: string | null;
  }[];
  await pushNotifications(
    rows.map((row) => ({
      userId: row.user_id,
      kind: row.kind as NewNotification['kind'],
      cardId: row.card_id,
      boardId: row.board_id,
      actorId: row.actor_id,
      body: row.body,
      href: row.href,
    })),
  );
}

/** Add a card at the end of a list. Returns the card id. */
export async function createCard(
  listId: string,
  title: string,
  clientOp: string | undefined,
  // Required: an explicit undefined is refused before the call is sent.
  extra: NewCardExtra,
): Promise<string> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(listId, 'list id');
  const user = await requireUser(supabase);
  const cardTitle = cleanText(title, 'Card title', 200);
  // One write path (ADR-5): the same per-op function the MCP create_card
  // tool runs, under the caller's own JWT. The position allocation, the
  // insert and the 'created' event land in ONE transaction (the
  // allocator's sequence bumps roll back with a failed insert).
  const { data, error } = await supabase.rpc('mcp_create_card', {
    p_user_id: user.id,
    p_arg: {
      list_id: id,
      title: cardTitle,
      description: String(extra.description ?? '').slice(0, 8000),
      ...(extra.priority ? { priority: String(extra.priority) } : {}),
      tag_ids: (extra.tags ?? []).map((tag) => String(tag.id)),
      assignees: (extra.assignees ?? []).map(String),
      links: (extra.links ?? []).map((url) => ({ url: String(url) })),
      // The provisional-create identity stamp (0012): the sync engine's
      // echo retires the op by it.
      ...(clientOp ? { client_op: clientOp } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not create that card');
  const cardId = (data as { data?: { card_id?: string } } | null)?.data?.card_id;
  if (!cardId) throw new Error('Could not create that card');
  await pushRows(data);
  return cardId;
}

export async function updateCard(
  cardId: string,
  patch: {
    title?: string;
    description?: string;
    priority?: string | null;
    /** Stable tag ids (the workspace's shared vocabulary). */
    tagIds?: string[];
    assignees?: string[];
  },
  clientOp?: string | null,
  /** Offline optimistic concurrency (#257, ADR-0025): the values the
   * user SAW when they made the edit. The op refuses with CONFLICT —
   * keeping the teammate's change — when a compared field's current
   * value differs from both this and the new value. */
  expected?: {
    title?: string;
    description?: string;
    priority?: string | null;
  },
) {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(cardId, 'card id');
  const user = await requireUser(supabase);
  // Shape validation stays at the edge; the op owns the rest (ADR-5's
  // single write path — the same function the MCP update_card tool runs,
  // under the caller's own JWT): the field updates, the tag/assignee
  // replaces, the timeline events and the notification rows all land
  // in ONE transaction.
  const arg: Record<string, unknown> = { card_id: id };
  if (patch.title !== undefined) arg.title = cleanText(patch.title, 'Card title', 200);
  if (patch.description !== undefined) arg.description = String(patch.description).slice(0, 8000);
  if (patch.priority !== undefined) {
    if (patch.priority !== null && !['low', 'medium', 'high', 'urgent'].includes(patch.priority)) {
      throw new Error('Unknown priority');
    }
    arg.priority = patch.priority;
  }
  if (patch.tagIds !== undefined)
    arg.tag_ids = [...new Set(patch.tagIds)].filter((tagId) => /^[0-9a-f-]{36}$/i.test(tagId));
  if (patch.assignees !== undefined)
    arg.assignees = [...new Set(patch.assignees)].filter((teamId) =>
      /^[0-9a-f-]{36}$/i.test(teamId),
    );
  // A card opened mid-provisional still carries its temp id — the op
  // resolves it to the durable row (same client_op) inside the call.
  if (clientOp) arg.client_op = clientOp;
  // The offline guard rides only for fields this call changes
  // (ADR-0025): untouched fields merge, they never conflict.
  const guard: Record<string, unknown> = {};
  if (patch.title !== undefined && expected?.title !== undefined) guard.title = expected.title;
  if (patch.description !== undefined && expected?.description !== undefined)
    guard.description = expected.description;
  if (patch.priority !== undefined && expected?.priority !== undefined)
    guard.priority = expected.priority;
  if (Object.keys(guard).length > 0) arg.expected = guard;
  const { data, error } = await supabase.rpc('mcp_update_card', {
    p_user_id: user.id,
    p_arg: arg as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not update that card');
  await pushRows(data);
}

/** Find or create a workspace tag by name — the shared vocabulary: the
 *  same name always resolves to the same stable id. The description only
 *  rides the CREATE (re-using a tag never clobbers its description). */
export async function findOrCreateTag(
  workspaceId: string,
  rawName: string,
  description?: string,
): Promise<{ id: string; name: string; description: string }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const wsId = assertId(workspaceId, 'workspace id');
  const user = await requireUser(supabase);
  const name = cleanText(rawName, 'Tag', 24).trim().toLowerCase();
  if (!name) throw new Error('Tag name is empty');
  // One write path (ADR-5): the same per-op function the MCP create_tag
  // tool runs — find-or-create in one transaction, so the race the TS
  // writer had to re-read after is gone.
  const { data, error } = await supabase.rpc('mcp_create_tag', {
    p_user_id: user.id,
    p_arg: {
      workspace_id: wsId,
      name,
      description: String(description ?? '').slice(0, 500),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not save the tag');
  const tag = (data as { data?: { tag_id?: string; name?: string; description?: string } } | null)
    ?.data;
  if (!tag?.tag_id) throw new Error('Could not save the tag');
  return { id: tag.tag_id, name: tag.name ?? name, description: tag.description ?? '' };
}

/** The card's durable id: the given id, or — when the caller opened the
 *  card while its provisional (relayed) row was still in view — the row
 *  carrying the same client_op. RLS gates the fallback to visible cards. */ export async function resolveCardId(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
  cardId: string,
  clientOp?: string | null,
): Promise<string> {
  const { data } = await supabase.from('cards').select('id').eq('id', cardId).maybeSingle();
  if (data) return cardId;
  if (clientOp) {
    const fallback = await supabase
      .from('cards')
      .select('id')
      .eq('client_op', clientOp)
      .maybeSingle();
    if (fallback.data) return fallback.data.id;
  }
  return cardId; // not found — let the caller's write surface the error
}

/**
 * Resolve a card — hide it from the board without deleting anything
 * (the time capsule, 0059). The RPC checks access, stamps the card, and
 * logs the "resolved" event; the row stays fully editable.
 */
export async function resolveCard(cardId: string): Promise<{ alreadyResolved: boolean }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(cardId, 'card id');
  const user = await requireUser(supabase);
  // One write path (ADR-5): the same per-op function the MCP resolve_card
  // tool runs (it also pins the acting user to the JWT subject).
  // #257: the replay of an offline-queued delete whose card a teammate
  // already resolved is a SUCCESS that says so, not an error.
  const { data, error } = await supabase.rpc('mcp_resolve_card', {
    p_user_id: user.id,
    p_arg: { card_id: id } as never,
  });
  // Catalogue raises (0097) arrive with their human text ("this card is
  // resolved — unresolve it first"); anything else stays generic.
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not resolve that card');
  return {
    alreadyResolved:
      (data as { data?: { already_resolved?: boolean } } | null)?.data?.already_resolved ?? false,
  };
}

/** Add or remove a link, release an agent's claim, or clear "needs you": the same functions
 *  the MCP tools run. A person may release any claim (an agent only its
 *  own), so a crashed run never keeps a card. */
export async function markCard(
  cardId: string,
  change: Exclude<CardMark, { answer: unknown } | { reply: unknown }>,
): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const card_id = assertId(cardId, 'card id');
  const user = await requireUser(supabase);
  const args = (extra: Record<string, unknown>) => ({
    p_user_id: user.id,
    p_arg: { card_id, ...extra } as never,
  });
  const { error } =
    'seen' in change
      ? await supabase.rpc('mcp_set_card_status', args({ needs_you: false }))
      : 'release' in change
        ? await supabase.rpc('mcp_release_card', args({}))
        : 'link' in change
          ? await supabase.rpc('mcp_add_card_link', args({ url: String(change.link.url) }))
          : await supabase.rpc('mcp_remove_card_link', args({ url: String(change.unlink) }));
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not update that card');
}

/**
 * Unresolve a card — back to its frozen list. The RPC heals the position
 * when the old slot collided with neighbors that moved, falls back to
 * the board's first LIVE list when the frozen list was deleted (#268 —
 * the trail records 'previous list deleted'), refuses with "add a list
 * first" when no live list remains, and logs every part of it.
 */
export async function unresolveCard(cardId: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(cardId, 'card id');
  const user = await requireUser(supabase);
  // One write path (ADR-5): the same per-op function the MCP
  // unresolve_card tool runs (it also pins the acting user to the JWT
  // subject).
  const { error } = await supabase.rpc('mcp_unresolve_card', {
    p_user_id: user.id,
    p_arg: { card_id: id } as never,
  });
  // Catalogue raises (0097) arrive with their human text ("the board has
  // no lists to restore this card to — add a list first"); anything else
  // stays generic.
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not restore that card');
}

/**
 * Move a card to a list at a fractional position. The client computes the
 * midpoint between neighbours (see board-store.ts); the server trusts the
 * number but re-validates the ids and, via RLS, that the caller is an
 * editor of the card's board.
 */
export async function moveCard(
  cardId: string,
  toListId: string,
  position: number,
  /** Offline optimistic concurrency (#257, ADR-0025): the list the card
   * was in when the user moved it. When a teammate has since moved the
   * card elsewhere, the op refuses with CONFLICT and keeps their
   * placement. */
  expected?: { list_id: string },
) {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(cardId, 'card id');
  const listId = assertId(toListId, 'list id');
  const user = await requireUser(supabase);
  if (!Number.isFinite(position) || position <= 0 || position >= 1e15) {
    throw new Error('Invalid position');
  }
  // One write path (ADR-5): the same per-op function the MCP move_card
  // tool runs, under the caller's own JWT — the not-found guard, the
  // cross-board guard, the resolved-card guard and the 'moved' event
  // (same-list reorders stay out of the timeline) all ride the op's
  // single transaction.
  const { error } = await supabase.rpc('mcp_move_card', {
    p_user_id: user.id,
    p_arg: {
      card_id: id,
      list_id: listId,
      position,
      // The offline conflict guard (#257): compare-and-move under the
      // row lock, against the list the user saw.
      ...(expected ? { expected: { list_id: assertId(expected.list_id, 'list id') } } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not move that card');
}
