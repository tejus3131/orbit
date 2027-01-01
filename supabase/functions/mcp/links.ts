// Every answer that names a card, a comment, a chat message, a list or a
// board carries `open_url`: a link the agent can give its human. Added at the
// one place all answers pass, so a new tool has it from its first call.
import { type Place, shortPath } from './short-link.ts';

type Item = Record<string, unknown>;
export type Lookup = (ids: string[]) => Promise<(Place & { id: string })[] | null>;

/** The most exact first: a comment before its card, a card before its list. */
const ID_FIELDS = ['comment_id', 'message_id', 'id', 'card_id', 'list_id', 'board_id'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const isItem = (value: unknown): value is Item =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const idsOf = (item: Item): string[] =>
  ID_FIELDS.map((field) => item[field]).filter(
    (id): id is string => typeof id === 'string' && UUID.test(id),
  );

export async function withLinks(op: string, data: unknown, origin: string, lookup: Lookup): Promise<unknown> {
  // A card's history is one card, told line by line.
  if (!isItem(data) || op === 'get_card_events') return data;
  const items = Array.isArray(data.items) ? data.items.filter(isItem) : [];
  const parts = [data, data.card, data.board, ...items].filter(isItem);
  const ids = [...new Set(parts.flatMap(idsOf))];
  const places = new Map((ids.length ? await lookup(ids).catch(() => null) : null)?.map((place) => [place.id, place]));
  const linked = <T>(value: T): T => {
    if (!isItem(value)) return value;
    const place = idsOf(value)
      .map((id) => places.get(id))
      .find((found) => found);
    return place ? { ...value, open_url: `${origin}${shortPath(place)}` } : value;
  };
  // A direct message or channel opens by its own id; so do its messages.
  const talk = (value: Item): Item => {
    const id = value.conversation_id ?? data.conversation_id;
    return typeof id === 'string' && !value.open_url ? { ...value, open_url: `${origin}/c/${id}` } : value;
  };
  return talk(linked({
    ...data,
    ...(isItem(data.card) ? { card: linked(data.card) } : {}),
    ...(isItem(data.board) ? { board: linked(data.board) } : {}),
    ...(Array.isArray(data.items) ? { items: data.items.map((item) => (isItem(item) ? talk(linked(item)) : item)) } : {}),
  }));
}
