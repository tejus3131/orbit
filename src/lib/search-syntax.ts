// The search box and the filter buttons are one state: the query string, which
// is also the address (#175). `board:x tag:"two words" assignee:me is:finished`.
import { exactFirst, parseCardNumberQuery } from './search-query';

const LIST_KEYS = ['board', 'tag', 'assignee', 'creator', 'priority'] as const;
export type FilterKey = (typeof LIST_KEYS)[number];
export type Status = 'open' | 'finished' | 'any';

export type ParsedSearch = Record<FilterKey, string[]> & { text: string; is: Status };

const TOKEN = /(^|\s)(is|board|tag|assignee|creator|priority):("[^"]*"?|\S*)/gi;
const STATUS: Record<string, Status> = {
  open: 'open',
  unresolved: 'open',
  finished: 'finished',
  resolved: 'finished',
  any: 'any',
  both: 'any',
};

const bare = (value: string) => value.replace(/"/g, '').trim();

export function parseSearch(query: string): ParsedSearch {
  const parsed: ParsedSearch = {
    text: '',
    is: 'open',
    board: [],
    tag: [],
    assignee: [],
    creator: [],
    priority: [],
  };
  parsed.text = query
    .replace(TOKEN, (_match, _space, key: string, raw: string) => {
      const value = bare(raw);
      const name = key.toLowerCase();
      if (name === 'is') parsed.is = STATUS[value.toLowerCase()] ?? parsed.is;
      else if (value) parsed[name as FilterKey].push(value.replace(/^@/, ''));
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  return parsed;
}

const token = (key: string, value: string) =>
  /\s/.test(value) ? `${key}:"${value}"` : `${key}:${value}`;

/** The query with one filter set to these values, everything else kept. */
export function setFilter(query: string, key: FilterKey | 'is', values: readonly string[]): string {
  const rest = query
    .replace(TOKEN, (match, space: string, found: string) =>
      found.toLowerCase() === key ? space : match,
    )
    .replace(/\s+/g, ' ')
    .trim();
  const added = values
    .filter((value) => !(key === 'is' && value === 'open'))
    .map((value) => token(key, value));
  return [rest, ...added].filter(Boolean).join(' ');
}

export type SearchNames = {
  boards: readonly { id: string; name: string }[];
  tags: readonly { id: string; name: string }[];
  members: readonly {
    person_id: string;
    user_id: string;
    display_name: string | null;
    email?: string | null;
  }[];
  teams: readonly { id: string; name: string; members: readonly { user_id: string }[] }[];
  /** The signed-in account, for `me`. */
  meId: string | null;
};

export type SearchFilters = {
  query: string;
  resolved: 'unresolved' | 'resolved' | 'both';
  boardIds: string[];
  tagIds: string[];
  priorities: string[];
  assigneeIds: string[];
  creatorIds: string[];
  untagged: boolean;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Names to ids. `unknown` lists what named nothing: such a search has no hits. */
export function resolveSearch(
  parsed: ParsedSearch,
  names: SearchNames,
): { filters: SearchFilters; unknown: string[] } {
  const unknown: string[] = [];
  const ids = (key: FilterKey, find: (value: string) => string[]) =>
    parsed[key].flatMap((value) => {
      const found = find(value);
      if (found.length === 0) unknown.push(token(key, value));
      return found;
    });
  const person = (value: string) =>
    names.members
      .filter((member) =>
        same(value, 'me')
          ? member.user_id === names.meId
          : same(member.display_name ?? '', value) ||
            same(member.email ?? '', value) ||
            member.person_id === value,
      )
      .map((member) => member.person_id);
  const named = <T extends { id: string; name: string }>(rows: readonly T[], value: string) =>
    rows.filter((row) => same(row.name, value) || row.id === value).map((row) => row.id);
  /** A person's cards include the ones assigned to their teams. */
  const withTeams = (id: string) => {
    const account = names.members.find((member) => member.person_id === id)?.user_id;
    const teams = names.teams.filter((team) => team.members.some((m) => m.user_id === account));
    return [id, ...teams.map((team) => team.id)];
  };

  const none = (value: string) => same(value, 'none');
  const assigneeIds = ids('assignee', (value) =>
    none(value) ? ['__none'] : [...person(value).flatMap(withTeams), ...named(names.teams, value)],
  );
  return {
    unknown,
    filters: {
      query: parsed.text,
      resolved:
        parsed.is === 'open' ? 'unresolved' : parsed.is === 'finished' ? 'resolved' : 'both',
      boardIds: ids('board', (value) => named(names.boards, value)),
      tagIds: ids('tag', (value) => (none(value) ? ['__none'] : named(names.tags, value))).filter(
        (id) => id !== '__none',
      ),
      priorities: parsed.priority.map((value) => (none(value) ? '__none' : value.toLowerCase())),
      assigneeIds: [...new Set(assigneeIds)],
      creatorIds: ids('creator', person),
      untagged: parsed.tag.some(none),
    },
  };
}

export type SavedCard = {
  id: string;
  number: number | null;
  title: string;
  description?: string | null;
  board_id: string;
  priority: string | null;
  created_by: string | null;
  resolved_at: string | null;
  updated_at: string;
  assignees: string[];
  tags: { id: string }[];
};

/** The offline answer: the server search's rules over the saved cards. */
export function searchSaved<T extends SavedCard>(cards: readonly T[], f: SearchFilters): T[] {
  const any = (wanted: string[], have: string[]) =>
    wanted.length === 0 || wanted.some((id) => have.includes(id));
  const kept = cards
    .filter(
      (card) =>
        (f.resolved === 'both' || (f.resolved === 'resolved') === !!card.resolved_at) &&
        any(f.boardIds, [card.board_id]) &&
        any(f.creatorIds, [card.created_by ?? '']) &&
        any(f.priorities, [card.priority ?? '__none']) &&
        any(f.assigneeIds, card.assignees.length > 0 ? card.assignees : ['__none']) &&
        any(
          f.tagIds,
          card.tags.map((tag) => tag.id),
        ) &&
        (!f.untagged || card.tags.length === 0),
    )
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const text = f.query.toLowerCase();
  if (!text) return kept;
  const number = parseCardNumberQuery(text);
  const needle = number === null ? text : String(number);
  return exactFirst(
    number === null ? [] : kept.filter((card) => card.number === number),
    kept.filter((card) =>
      `${card.title}\n${card.description ?? ''}`.toLowerCase().includes(needle),
    ),
  );
}
