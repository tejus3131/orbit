// The Activity tab's shape: newest first, by day, the person or agent named
// once for what they did in a row, and the same thing done again is one line.
import type { CardEventRow } from '../../../lib/boards';
import { dayOf } from '../../home/feed';

export type TrailLine = {
  /** The newest event of the line. */
  row: CardEventRow;
  count: number;
  /** First line of its day. */
  day: boolean;
  /** First line of one hand's stretch: it says who. */
  lead: boolean;
};

/** A pause this long starts a new stretch, so the time by the name is true. */
const STRETCH_MS = 60 * 60 * 1000;

const hand = (row: CardEventRow) =>
  JSON.stringify([row.actor_id, row.agent ?? false, row.connection_name ?? null]);

/** What makes two events the same news. Null: always its own line. */
function sameNews(row: CardEventRow): string | null {
  const { where, board_id: board, card_id: card } = row.detail ?? {};
  if (row.kind === 'mentioned') return JSON.stringify([row.kind, where, board, card]);
  return row.kind === 'description' ? row.kind : null;
}

/** Several edits in a row show as one change, from the first text to the last. */
function join(newer: CardEventRow, older: CardEventRow): CardEventRow {
  if (newer.kind !== 'description') return newer;
  return { ...newer, detail: { ...newer.detail, from: older.detail?.from } };
}

/** `rows` oldest first, as they are read. */
export function trailLines(rows: readonly CardEventRow[]): TrailLine[] {
  const lines: TrailLine[] = [];
  let previous: CardEventRow | undefined;
  for (const row of [...rows].reverse()) {
    const last = lines.at(-1);
    const day = !previous || dayOf(previous.created_at) !== dayOf(row.created_at);
    const lead =
      day ||
      hand(previous!) !== hand(row) ||
      Date.parse(previous!.created_at) - Date.parse(row.created_at) > STRETCH_MS;
    const news = sameNews(row);
    if (last && !lead && news !== null && sameNews(last.row) === news) {
      last.row = join(last.row, row);
      last.count += 1;
    } else {
      lines.push({ row, count: 1, day, lead });
    }
    previous = row;
  }
  return lines;
}
