// A pasted Orbit address becomes a mention of what it points to (ADR-0051).
import { createSupabaseRequestClient } from '../server/supabase';
import { orbitTarget, type OrbitTarget } from './nav/orbit-url';
import { isOnline } from './offline-state';
import { requireUser } from './require-user';

export type OrbitReference = {
  kind: 'team' | 'tag' | 'card' | 'board' | 'message' | 'comment';
  id: string;
  /** Its name now, without the `@` or `#` a chip puts before it. */
  label: string;
};

/** What to store for this address: `[label](kind:id)`. A person is their team
 *  in the workspace, as in every mention. Null when it is not an address of
 *  this Orbit, when you cannot see the thing, and offline. */
export async function referenceForUrl(url: string): Promise<OrbitReference | null> {
  const target = orbitTarget(url);
  if (!target || !isOnline()) return null;
  try {
    return await readReference(target);
  } catch {
    return null;
  }
}

/** Under the caller's own rights: a thing they cannot see is not there. */
async function readReference(target: OrbitTarget): Promise<OrbitReference | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const { kind, id } = target ?? {};
  if (!/^[0-9a-f-]{36}$/i.test(String(id)) || !(await requireUser(supabase))) return null;
  switch (kind) {
    case 'board': {
      const { data } = await supabase.from('boards').select('name').eq('id', id).maybeSingle();
      return data && { kind, id, label: data.name };
    }
    case 'tag': {
      const { data } = await supabase.from('tags').select('name').eq('id', id).maybeSingle();
      return data && { kind, id, label: data.name };
    }
    case 'card': {
      const { data } = await supabase
        .from('cards')
        .select('title, board:boards!cards_board_id_fkey(name)')
        .eq('id', id)
        .maybeSingle();
      return data?.board ? { kind, id, label: `${data.board.name} › ${data.title}` } : null;
    }
    case 'team':
    case 'user': {
      const teams = supabase
        .from('teams')
        .select('id, name, account:accounts!teams_account_id_fkey(display_name)');
      const { data } = await (
        kind === 'team' ? teams.eq('id', id) : teams.eq('account_id', id).eq('kind', 'person')
      ).limit(1);
      const team = data?.[0];
      return team
        ? { kind: 'team', id: team.id, label: team.account?.display_name ?? team.name }
        : null;
    }
    case 'message':
    case 'comment': {
      const { data } = await supabase
        .from('messages')
        .select(
          'agent, writer:teams!messages_author_fkey(name, account:accounts!teams_account_id_fkey(display_name)), board:boards!messages_board_id_fkey(name), card:cards!messages_card_id_fkey(number, title)',
        )
        .eq('id', id)
        .maybeSingle();
      if (!data) return null;
      const name = data.writer?.account?.display_name ?? data.writer?.name ?? 'Someone';
      const who = data.agent ? `${name}’s agent` : name;
      return data.card
        ? { kind: 'comment', id, label: `Comment from ${who} on #${data.card.number}` }
        : { kind: 'message', id, label: `Message from ${who} in ${data.board?.name ?? 'a board'}` };
    }
  }
}
