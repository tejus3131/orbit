// What the palette lists for a query (journeys: Commands). Pure: the screen
// reads the data, this decides what shows, in what order.
import { boardPath, personPath, tagPath, teamPath } from '../nav/addresses';
import type { Place } from '../nav/places';
import { parseCardNumberQuery } from '../search-query';
import type { WorkspaceDetail } from '../workspaces/types';
import { matching, type Command } from './registry';

export type PaletteItem = {
  key: string;
  group: string;
  title: string;
  detail?: string;
  icon?: 'user' | 'users' | 'tag' | 'kanban' | 'check-circle' | 'magnifying-glass';
  keys?: string;
  disabled?: string;
  /** Where it goes; an item has this or `run`. */
  href?: string;
  run?: () => void;
};

export type PaletteCard = {
  id: string;
  number: number | null;
  title: string;
  board_id: string;
  board_name: string;
  description?: string | null;
  resolved_at?: string | null;
};

export type PaletteData = {
  workspaceId: string | null;
  commands: readonly Command[];
  places: readonly Place[];
  boards: readonly { id: string; name: string }[];
  detail: Pick<WorkspaceDetail, 'members' | 'teams' | 'tags'> | null;
  cards: readonly PaletteCard[];
};

const PER_GROUP = 6;
/** A prefix asks for one kind of thing, so it may list more of it. */
const PER_PREFIX = 30;
const ACTION_ORDER = ['Do', 'Create', 'You', 'Help'];

export type Query = { only: 'actions' | 'people' | 'tags' | null; text: string };

/** `>` actions, `@` people and teams, `#` tags — except `#12`, which is a card. */
export function parsePaletteQuery(raw: string): Query {
  const query = raw.trim();
  if (query.startsWith('>')) return { only: 'actions', text: query.slice(1).trim() };
  if (query.startsWith('@')) return { only: 'people', text: query.slice(1).trim() };
  if (query.startsWith('#') && parseCardNumberQuery(query) === null) {
    return { only: 'tags', text: query.slice(1).trim() };
  }
  return { only: null, text: query };
}

/** Every word somewhere in the name; names that start with the text first. */
function byName<T>(rows: readonly T[], text: string, name: (row: T) => string): T[] {
  const needle = text.toLowerCase();
  const words = needle.split(/\s+/).filter(Boolean);
  const starts = (row: T) => Number(name(row).toLowerCase().startsWith(needle));
  return rows
    .filter((row) => words.every((word) => name(row).toLowerCase().includes(word)))
    .sort((a, b) => starts(b) - starts(a));
}

/** The saved cards that answer a query, the way the server search does: a
 *  number by number; finished cards only when asked for by number. */
export function matchCards(cards: readonly PaletteCard[], text: string): PaletteCard[] {
  if (!text) return [];
  const number = parseCardNumberQuery(text);
  if (number !== null) return cards.filter((card) => card.number === number);
  const open = cards.filter((card) => !card.resolved_at);
  const titled = byName(open, text, (card) => card.title);
  const described = byName(
    open.filter((card) => !titled.includes(card)),
    text,
    (card) => `${card.title} ${card.description ?? ''}`,
  );
  return [...titled, ...described];
}

const commandItem = (command: Command): PaletteItem => ({
  key: command.id,
  group: command.group,
  title: command.title,
  keys: command.keys,
  disabled: command.disabled,
  run: command.run,
});

/** What is on screen comes before what works anywhere. */
const onScreen = (command: Command) =>
  command.id.startsWith('card.') ? 0 : command.id.startsWith('board.') ? 1 : 2;

export function paletteItems(raw: string, data: PaletteData): PaletteItem[] {
  const { only, text } = parsePaletteQuery(raw);
  const ws = data.workspaceId;
  // Opening the palette from the palette is nothing to offer; and where the
  // page can be shared, a board's own "Copy link" says the same thing twice.
  const shared = data.commands.some((command) => command.id === 'share' && !command.disabled);
  const commands = data.commands
    .filter((command) => command.id !== 'palette' && !(shared && command.id === 'link.copy'))
    .sort((a, b) => onScreen(a) - onScreen(b));
  const found = matching(commands, text);
  // A place whose word starts as typed comes before things; a match inside a
  // word comes after them.
  const starts = (command: Command) => {
    const words = command.title.toLowerCase().split(/\W+/);
    return text
      .toLowerCase()
      .split(/\s+/)
      .every((typed) => words.some((word) => word.startsWith(typed)));
  };
  const places = found.filter((command) => command.group === 'Go to');
  const goTo = places.filter(starts).map(commandItem);
  // Its own group, or it would be drawn back up beside the good matches.
  const alsoGoTo = places
    .filter((command) => !starts(command))
    .map((command) => ({ ...commandItem(command), group: 'More places' }));
  const actions = found
    .filter((command) => command.group !== 'Go to')
    .sort((a, b) => ACTION_ORDER.indexOf(a.group) - ACTION_ORDER.indexOf(b.group))
    .map(commandItem);

  if (only === 'actions') return [...actions, ...goTo, ...alsoGoTo];

  const limit = only ? PER_PREFIX : PER_GROUP;
  const people = (): PaletteItem[] => {
    if (!ws || !data.detail) return [];
    const name = (member: WorkspaceDetail['members'][number]) =>
      member.display_name ?? member.email ?? 'Unnamed';
    const members = byName(data.detail.members, text, name)
      .slice(0, limit)
      .map((member) => ({
        key: member.person_id,
        group: 'People',
        title: name(member),
        detail: member.display_name ? (member.email ?? undefined) : undefined,
        icon: 'user' as const,
        href: personPath(member.person_id, ws),
      }));
    const teams = byName(data.detail.teams, text, (team) => team.name)
      .slice(0, limit)
      .map((team) => ({
        key: team.id,
        group: 'Teams',
        title: team.name,
        detail: `${team.members.length} ${team.members.length === 1 ? 'person' : 'people'}`,
        icon: 'users' as const,
        href: teamPath(team.id, ws),
      }));
    return [...members, ...teams];
  };
  const tags = (): PaletteItem[] =>
    !ws || !data.detail
      ? []
      : byName(data.detail.tags, text, (tag) => tag.name)
          .slice(0, limit)
          .map((tag) => ({
            key: tag.id,
            group: 'Tags',
            title: tag.name,
            icon: 'tag' as const,
            href: tagPath(ws, tag.id),
          }));

  if (only === 'people') return people();
  if (only === 'tags') return tags();

  if (!text) {
    const recent = data.places.slice(0, 5).map((place) => ({
      key: place.href,
      group: 'Recent',
      title: place.title,
      detail: place.context,
      icon: place.context ? ('check-circle' as const) : ('kanban' as const),
      // A place is kept without its workspace; a board of this one needs no lookup.
      href: data.boards.some((board) => board.id === place.boardId)
        ? place.href.replace(`/b/${place.boardId}`, boardPath(place.boardId, ws))
        : place.href,
    }));
    return [...recent, ...actions, ...goTo, ...alsoGoTo];
  }

  const boards = byName(data.boards, text, (board) => board.name)
    .slice(0, limit)
    .map((board) => ({
      key: board.id,
      group: 'Boards',
      title: board.name,
      icon: 'kanban' as const,
      href: boardPath(board.id, ws),
    }));
  const cards = data.cards.slice(0, PER_GROUP).map((card) => ({
    key: card.id,
    group: 'Cards',
    title: `${card.number ? `#${card.number} ` : ''}${card.title}`,
    detail: card.resolved_at ? `${card.board_name} · finished` : card.board_name,
    icon: 'check-circle' as const,
    href: `${boardPath(card.board_id, ws)}?card=${card.id}`,
  }));
  // Touch has no ⌘↵: digging further is a row too.
  const all: PaletteItem = {
    key: 'search.all',
    group: 'Search',
    title: `Search all cards for “${text}”`,
    icon: 'magnifying-glass',
    href: `/search?q=${encodeURIComponent(text)}`,
  };
  // A card asked for by number comes first.
  const things =
    parseCardNumberQuery(text) !== null
      ? [...cards, ...goTo, ...boards, ...people(), ...tags()]
      : [...goTo, ...boards, ...people(), ...cards, ...tags()];
  return [...things, ...alsoGoTo, ...actions, all];
}
