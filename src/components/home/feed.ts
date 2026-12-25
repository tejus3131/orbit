// "Around you" (journeys: Home): one item per thing and short stretch of
// time, never one line per edit.
import type { ActivityLine } from '../../lib/activity';

export type FeedItem = {
  /** The newest line of the group; the group's place in the feed. */
  head: ActivityLine;
  lines: ActivityLine[];
};

const WINDOW_MS = 2 * 60 * 60 * 1000;

function bucket(line: ActivityLine): string {
  const { kind, board_id: board, card_id: card } = line;
  if (kind.startsWith('member_')) return `${kind}:${line.subject}`;
  if (kind === 'comment.created') return `comment:${card}`;
  return card ? `card:${card}` : `${kind}:${board}`;
}

/** What a group of card lines amounts to: finishing outweighs adding, which
 *  outweighs moving. */
function verb({ head, lines }: FeedItem): string {
  if (!head.card_id || head.kind === 'comment.created') return head.kind;
  const done = lines.find((l) => l.kind === 'resolved' || l.kind === 'unresolved');
  if (done) return done.kind;
  if (lines.some((l) => l.kind === 'created')) return 'created';
  if (lines.some((l) => l.kind === 'moved')) return 'moved';
  return lines.every((l) => l.kind === head.kind) ? head.kind : 'updated';
}

/** Where the card ended up: the newest move. */
const movedTo = (item: FeedItem) => item.lines.find((l) => l.kind === 'moved')?.to ?? null;

/** Cards that had the same thing done to them read as one item. */
const BULK = ['created', 'resolved', 'unresolved', 'moved'];

export const dayOf = (iso: string) => new Date(iso).toDateString();

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function dayLabel(iso: string): string {
  const yesterday = new Date(Date.now() - 86_400_000).toDateString();
  if (dayOf(iso) === new Date().toDateString()) return 'Today';
  if (dayOf(iso) === yesterday) return 'Yesterday';
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** One pass of folding: a line or item joins the open group of its key when
 *  it is within the window of that group's newest line. */
function fold(items: readonly FeedItem[], keyOf: (item: FeedItem) => string | null): FeedItem[] {
  const out: FeedItem[] = [];
  const open = new Map<string, FeedItem>();
  for (const item of items) {
    const key = keyOf(item);
    const { actorId, agent, at } = item.head;
    const full = key === null ? null : `${actorId}:${agent}:${dayOf(at)}:${key}`;
    const group = full === null ? undefined : open.get(full);
    if (group && Date.parse(group.head.at) - Date.parse(at) <= WINDOW_MS) {
      group.lines.push(...item.lines);
      continue;
    }
    const next = { head: item.head, lines: [...item.lines] };
    if (full !== null) open.set(full, next);
    out.push(next);
  }
  return out;
}

/** `lines` newest first, as the read returns them. First one row per card,
 *  then cards that share what happened. */
export function groupFeed(lines: readonly ActivityLine[]): FeedItem[] {
  const perThing = fold(
    lines.map((line) => ({ head: line, lines: [line] })),
    (item) => bucket(item.head),
  );
  return fold(perThing, (item) => {
    const what = verb(item);
    if (!item.head.card_id || !BULK.includes(what)) return null;
    return `${what}:${item.head.board_id}:${what === 'moved' ? movedTo(item) : ''}`;
  });
}

const cardName = (line: ActivityLine) =>
  line.card_title === null
    ? 'a card'
    : `${line.card_number === null ? '' : `#${line.card_number} `}${line.card_title}`;

/** The distinct cards of a group, newest first. */
export const groupCards = (item: FeedItem): string[] => [
  ...new Map(item.lines.filter((l) => l.card_id).map((l) => [l.card_id, cardName(l)])).values(),
];

const ONE: Record<string, string> = {
  created: 'added',
  resolved: 'finished',
  unresolved: 'reopened',
  renamed: 'renamed',
  priority: 'changed the priority of',
  tags: 'changed the tags of',
  assignees: 'changed who is on',
  description: 'edited the description of',
};

/** What happened, without who: "added 3 cards", "moved #2 Ship it to Done". */
export function feedSentence(item: FeedItem): string {
  const { head, lines } = item;
  const cards = groupCards(item);
  const thing = cards.length > 1 ? `${cards.length} cards` : cardName(head);
  const board = head.board_name ?? 'a board';
  const count = (one: string, many: string) => (lines.length > 1 ? `${lines.length} ${many}` : one);
  const what = verb(item);
  switch (what) {
    case 'member_joined':
      return 'joined the workspace';
    case 'member_left':
      return 'left the workspace';
    case 'board.created':
      return `created the board ${board}`;
    case 'board.renamed':
      return `renamed the board ${board}`;
    case 'board.retired':
      return `retired the board ${board}`;
    case 'board.revived':
      return `brought back the board ${board}`;
    case 'chat.message':
      return `wrote ${count('a message', 'messages')} in ${board}`;
    case 'comment.created':
      return lines.length > 1
        ? `left ${lines.length} comments on ${thing}`
        : `commented on ${thing}`;
    case 'moved': {
      const to = movedTo(item);
      return `moved ${thing}${to ? ` to ${to}` : ''}`;
    }
  }
  if (what.startsWith('list.')) return `changed the lists of ${board}`;
  return `${ONE[what] ?? 'updated'} ${thing}`;
}
