// What a panel reads, several views in one request. An AI app sends a panel's
// requests one by one and may wait a second or two around each, so a panel that
// reads piece by piece feels slow however fast Orbit answers. It also asks for
// what its person is likely to open next.
import type { Lookup } from './links.ts';
import { panelRead, VIEW_NAMES } from './panels.ts';

type Args = Record<string, unknown>;
type Item = Record<string, unknown>;
export type Outcome = { op: string; data: unknown } | { error: string };
/** One read, held to the connection's permissions. */
type Exec = (op: string, grant: string, args: Args) => Promise<Outcome>;
/** Trims an answer and gives it its links. */
type Finish = (op: string, data: unknown) => Promise<unknown>;

/** The most views in one request: a board is two reads, a card up to three. */
export const MOST_WANTS = 6;

export const WANTS = {
  type: 'array',
  minItems: 1,
  maxItems: MOST_WANTS,
  items: {
    type: 'object',
    properties: {
      view: { type: 'string', enum: VIEW_NAMES },
      board_id: { type: 'string', format: 'uuid' },
      card_id: { type: 'string', format: 'uuid' },
      workspace_id: { type: 'string', format: 'uuid' },
      lists: { type: 'boolean' },
    },
    required: ['view'],
    additionalProperties: false,
  },
};

const failed = (one: Outcome): one is { error: string } => 'error' in one;

export async function panelLoad(wants: Args[], exec: Exec, finish: Finish, extra: (want: Args) => Item): Promise<Item[]> {
  const raw = await Promise.all(wants.map(async (want) => {
    const read = VIEW_NAMES.includes(String(want.view)) ? panelRead(want) : 'Error: ORB_VALIDATION \u2014 unknown view';
    if (typeof read === 'string') return { want, parts: { main: { error: read } as Outcome } };
    const main = exec(read.op, read.grant, read.args);
    const parts: Record<string, Outcome> = {};
    if (want.view === 'board') {
      parts.cards = await exec('get_cards', 'get_cards', { board_id: want.board_id, include_description: true, limit: 100 });
    }
    if (want.view === 'card') {
      parts.comments = await exec('list_comments', 'list_comments', { card_id: want.card_id, order: 'newest', limit: 10 });
      const card = await main;
      if (want.lists && !failed(card)) {
        parts.board = await exec('get_board', 'get_board', { board_id: (card.data as Item).board_id });
      }
    }
    parts.main = await main;
    return { want, parts };
  }));
  // All at once, so that every link comes from one look-up.
  return await Promise.all(raw.map(async ({ want, parts }) => {
    const names = Object.keys(parts);
    const ready = await Promise.all(names.map(async (name) => {
      const part = parts[name];
      return failed(part) ? part : ((await finish(part.op, part.data)) as Item);
    }));
    const at = Object.fromEntries(names.map((name, i) => [name, ready[i]])) as Record<string, Item>;
    const place = { view: want.view, id: want.board_id ?? want.card_id ?? want.workspace_id };
    if (failed(parts.main)) return { ...place, error: parts.main.error };
    if (want.view === 'board') {
      return { ...place, data: { ...at.main, cards: at.cards.items ?? [], next_cursor: at.cards.next_cursor, problem: at.cards.error } };
    }
    if (want.view === 'card') return { ...place, data: { card: at.main, comments: at.comments, lists: at.board?.lists } };
    return { ...place, data: { ...at.main, ...extra(want) } };
  }));
}

/** Look-ups asked for in the same moment become one. */
export function together(lookup: Lookup): Lookup {
  let ids: string[] = [], next: ReturnType<Lookup> | null = null;
  return (more: string[]) => {
    ids.push(...more);
    next ??= Promise.resolve().then(() => {
      const all = [...new Set(ids)];
      ids = [];
      next = null;
      return lookup(all);
    });
    return next;
  };
}
