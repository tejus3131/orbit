// What a board shows is in its address (W3), so back, refresh and a shared
// link keep it. Within one kind the choices are "any of", across kinds "all".
import type { CardView } from './boards';

export type BoardFilters = {
  mine: boolean;
  /** Cards an agent marked as waiting for a person. */
  needsYou: boolean;
  people: string[];
  tags: string[];
  priorities: string[];
};

const PARAMS = { people: 'person', tags: 'tag', priorities: 'priority' } as const;
export type FilterKind = keyof typeof PARAMS;

export function filtersOf(search: string): BoardFilters {
  const params = new URLSearchParams(search);
  return {
    mine: params.get('mine') === '1',
    needsYou: params.get('needs') === 'you',
    people: params.getAll(PARAMS.people),
    tags: params.getAll(PARAMS.tags),
    priorities: params.getAll(PARAMS.priorities),
  };
}

export const filtering = (filters: BoardFilters) =>
  filters.mine ||
  filters.needsYou ||
  filters.people.length > 0 ||
  filters.tags.length > 0 ||
  filters.priorities.length > 0;

/** `search` with these filters and everything else (the panel) untouched. */
export function withFilters(search: string, filters: BoardFilters): string {
  const params = new URLSearchParams(search);
  params.delete('mine');
  if (filters.mine) params.set('mine', '1');
  params.delete('needs');
  if (filters.needsYou) params.set('needs', 'you');
  for (const [kind, name] of Object.entries(PARAMS) as [FilterKind, string][]) {
    params.delete(name);
    for (const value of filters[kind]) params.append(name, value);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function matchesFilters(
  card: Pick<CardView, 'assignees' | 'priority' | 'needs_you'>,
  tagIds: readonly string[],
  filters: BoardFilters,
  /** My own assignee id and the teams I am in. */
  myTeams: readonly string[],
): boolean {
  if (filters.mine && !card.assignees.some((id) => myTeams.includes(id))) return false;
  if (filters.needsYou && !card.needs_you) return false;
  if (filters.people.length && !card.assignees.some((id) => filters.people.includes(id)))
    return false;
  if (filters.tags.length && !tagIds.some((id) => filters.tags.includes(id))) return false;
  if (filters.priorities.length && !filters.priorities.includes(card.priority ?? '')) return false;
  return true;
}

/** A slot in the shown (filtered) list, as a slot in the whole list. */
export function fullIndex(
  all: readonly { id: string }[],
  shown: readonly { id: string }[],
  index: number,
): number {
  if (index < shown.length) return all.findIndex((card) => card.id === shown[index]!.id);
  const last = shown.at(-1);
  return last ? all.findIndex((card) => card.id === last.id) + 1 : all.length;
}
