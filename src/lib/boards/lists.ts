// List mutations: create, rename/describe, delete. Shape validation
// stays at the edge; the per-op functions own the rest (ADR-5's single
// write path — the same functions the MCP tools run).
import { createSupabaseRequestClient } from '../../server/supabase';
import { orbitFromPostgrest, OrbitError } from '../errors/catalogue';
import { assertId, cleanText, listDescriptionError, requireUser } from './helpers';

export async function createList(boardId: string, name: string, clientOp?: string) {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(boardId, 'board id');
  const user = await requireUser(supabase);
  // One write path (ADR-5): the same per-op function the MCP create_list
  // tool runs — the atomic position allocation (the per-board counter
  // row serializes concurrent creations), the insert and the 'created'
  // event land in ONE transaction.
  const { error } = await supabase.rpc('mcp_create_list', {
    p_user_id: user.id,
    p_arg: {
      board_id: id,
      name: cleanText(name, 'List name', 80),
      // The provisional-create identity stamp (0012).
      ...(clientOp ? { client_op: clientOp } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not create that list');
}

/** List settings: rename and/or set the description (editors only). */
export async function updateList(listId: string, patch: { name?: string; description?: string }) {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(listId, 'list id');
  const user = await requireUser(supabase);
  // Shape validation stays at the edge; the op owns the rest (ADR-5's
  // single write path — the same function the MCP update_list tool
  // runs), so a rename can never drift from the agent path.
  const arg: Record<string, unknown> = { list_id: id };
  if (patch.name !== undefined) arg.name = cleanText(patch.name, 'List name', 80);
  if (patch.description !== undefined) {
    // #272: refuse, never cut (the cleanBody rule, #225). The MCP edge
    // schema already refuses agents at the same cap, so the web refusing
    // here keeps every surface identical instead of silently trimming.
    const over = listDescriptionError(patch.description);
    if (over) throw new OrbitError('VALIDATION', over);
    arg.description = String(patch.description);
  }
  if (Object.keys(arg).length === 1) return;
  const { error } = await supabase.rpc('mcp_update_list', {
    p_user_id: user.id,
    p_arg: arg as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not update that list');
}

export async function deleteList(listId: string): Promise<{ alreadyGone: boolean }> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(listId, 'list id');
  const user = await requireUser(supabase);
  // One write path (ADR-5): the same per-op function the MCP delete_list
  // tool runs. #268: the delete is a mark (deleted_at/deleted_by) — the
  // row stays because cards.list_id cascades, so a list holding only
  // resolved cards can finally be deleted without erasing them. Only
  // OPEN cards refuse, and that rule lives only in SQL now, identical
  // for web and MCP.
  // #257: a list that is already gone (the replay of an offline-queued
  // delete) is a SUCCESS that says so, not an error.
  const { data, error } = await supabase.rpc('mcp_delete_list', {
    p_user_id: user.id,
    p_arg: { list_id: id } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not delete that list');
  return {
    alreadyGone:
      (data as { data?: { already_gone?: boolean } } | null)?.data?.already_gone ?? false,
  };
}
