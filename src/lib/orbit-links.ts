// What an Orbit address points to, by name: a pasted one becomes a mention of it
// (ADR-0051), and one that stands in a text reads as its name.
import { createSignal } from 'solid-js';

import { createSupabaseRequestClient } from '../server/supabase';
import { orbitTarget, type OrbitTarget } from './nav/orbit-url';
import { isOnline } from './offline-state';
import { requireUser } from './require-user';

export type OrbitReference = {
  kind: 'team' | 'tag' | 'card' | 'board' | 'message' | 'comment' | 'conversation' | 'workspace';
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
    return (await readReferences([target]))[0] ?? null;
  } catch {
    return null;
  }
}

// ── names of addresses that stand in a text as they are ────────────────────
type Held = { at: number; found: OrbitReference | null };
const held = new Map<string, Held>();
const [changed, setChanged] = createSignal(0, { ownedWrite: true });
/** A name may change, and access may come. */
const FRESH_MS = 5 * 60_000;
let wanted = new Map<string, OrbitTarget>();

/** What this address names, for this reader: undefined while nobody knows,
 *  null when it is not there for them. Asking makes it known: read where the
 *  answer is shown, it comes by itself. */
export function namedAddress(target: OrbitTarget): OrbitReference | null | undefined {
  changed();
  const key = `${target.kind}:${target.id}`;
  const known = held.get(key);
  if ((!known || Date.now() - known.at > FRESH_MS) && !wanted.has(key)) {
    if (wanted.size === 0) queueMicrotask(ask);
    wanted.set(key, target);
  }
  return known?.found;
}

function ask(): void {
  const now = [...wanted].slice(0, MOST);
  wanted = new Map();
  if (!isOnline()) return;
  void readReferences(now.map(([, target]) => target)).then(
    (found) => {
      now.forEach(([key], at) => held.set(key, { at: Date.now(), found: found[at] ?? null }));
      setChanged((n) => n + 1);
    },
    // The address stays what it is, and works.
    () => {},
  );
}

const MOST = 50;
/** Under the caller's own rights: a thing they cannot see is not there. */
async function readReferences(targets: OrbitTarget[]): Promise<(OrbitReference | null)[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!Array.isArray(targets) || !(await requireUser(supabase))) return [];
  return Promise.all(targets.slice(0, MOST).map((target) => readReference(supabase, target)));
}

async function readReference(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
  target: OrbitTarget,
): Promise<OrbitReference | null> {
  const { kind, id } = target ?? {};
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return null;
  switch (kind) {
    case 'workspace': {
      const { data } = await supabase.from('workspaces').select('name').eq('id', id).maybeSingle();
      return data && { kind, id, label: data.name };
    }
    case 'conversation': {
      const { data } = await supabase
        .from('channels')
        .select('kind, name')
        .eq('id', id)
        .maybeSingle();
      return data && { kind, id, label: data.name ? `#${data.name}` : 'Direct message' };
    }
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
        : {
            kind: 'message',
            id,
            // Names of private places stay out of what others will read.
            label: data.board ? `Message from ${who} in ${data.board.name}` : `Message from ${who}`,
          };
    }
  }
}
