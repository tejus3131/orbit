// The app's short links (`/s/<code>`, src/lib/nav/share.ts), for the few
// addresses an MCP answer needs. The code is the address itself, so nothing
// is stored and nothing is asked for. This bundle cannot import src/; a unit
// test there opens what this writes (share.test.tsx).

const VERSION = 1;
const BOARD = 2;
const UUID_TAG = 0x40;
const SEPARATOR = 0x7f;
const KEY = { card: 0x80, chat: 0x81, comment: 0x84 };

export type Place = { board_id: string; card_id: string | null; message_id: string | null };

const uuidBytes = (uuid: string): number[] => [
  UUID_TAG,
  ...uuid.replaceAll('-', '').match(/../g)!.map((pair) => parseInt(pair, 16)),
];

/** The board, the card on it, a comment on that card, or a chat message. */
export function shortPath({ board_id, card_id, message_id }: Place): string {
  const bytes = [VERSION, BOARD, ...uuidBytes(board_id), SEPARATOR];
  if (card_id) bytes.push(KEY.card, ...uuidBytes(card_id));
  if (message_id) bytes.push(card_id ? KEY.comment : KEY.chat, ...uuidBytes(message_id));
  const code = btoa(String.fromCharCode(...bytes));
  return `/s/${code.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;
}
