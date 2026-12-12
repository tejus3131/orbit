// "Around you" (journeys: Home): one item per thing and short stretch of
// time, never one line per edit.
import type { ActivityLine } from '../../lib/activity';

export type FeedItem = {
  /** The newest line of the group; the group's place in the feed. */
  head: ActivityLine;
  lines: ActivityLine[];
};

const WINDOW_MS = 2 * 60 * 60 * 1000;
const BULK = ['created', 'resolved', 'unresolved'];

function bucket(line: ActivityLine): string {
  const { kind, board_id: board, card_id: card } = line;
  if (kind.startsWith('member_')) return `${kind}:${line.subject}`;
  if (kind === 'comment.created') return `comment:${card}`;
  if (card && BULK.includes(kind)) return `${kind}:${board}`;
  if (card && kind === 'moved') return `moved:${board}:${line.to}`;
  return card ? `card:${card}` : `${kind}:${board}`;
}

export const dayOf = (iso: string) => new Date(iso).toDateString();

/** `lines` newest first, as the read returns them. */
export function groupFeed(lines: readonly ActivityLine[]): FeedItem[] {
  const items: FeedItem[] = [];
  const open = new Map<string, FeedItem>();
  for (const line of lines) {
    const key = `${line.actorId}:${line.agent}:${dayOf(line.at)}:${bucket(line)}`;
    const group = open.get(key);
    if (group && Date.parse(group.head.at) - Date.parse(line.at) <= WINDOW_MS) {
      group.lines.push(line);
      continue;
    }
    const item = { head: line, lines: [line] };
    open.set(key, item);
    items.push(item);
  }
  return items;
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
  switch (head.kind) {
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
    case 'moved':
      return `moved ${thing}${head.to ? ` to ${head.to}` : ''}`;
  }
  if (head.kind.startsWith('list.')) return `changed the lists of ${board}`;
  const same = lines.every((line) => line.kind === head.kind);
  return `${(same && ONE[head.kind]) || 'updated'} ${thing}`;
}
