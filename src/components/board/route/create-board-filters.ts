// The board's filters, read from and written to the address. Changing one
// replaces the current history step (journeys: What adds a step).
import { useLocation, useNavigate } from '@solidjs/router';
import { createMemo } from 'solid-js';

import {
  filtering,
  filtersOf,
  matchesFilters,
  withFilters,
  type BoardFilters,
  type FilterKind,
} from '../../../lib/board-filters';
import type { CardView } from '../../../lib/boards';
import { useEntities } from '../../../lib/entity-store';
import type { BoardActions } from './create-board-actions';
import type { BoardSync } from './create-board-sync';

export function createBoardFilters(sync: BoardSync, detail: BoardActions['detail']) {
  const location = useLocation();
  const navigate = useNavigate();
  const entities = useEntities();
  const filters = createMemo(() => filtersOf(location.search));
  const active = () => filtering(filters());
  // A card I add while filtered stays visible: adding must never look like
  // nothing happened. Changing the filter asks the question afresh.
  const added = new Set<string>();
  const set = (next: BoardFilters) => {
    added.clear();
    navigate(location.pathname + withFilters(location.search, next), { replace: true });
  };
  const toggle = (kind: FilterKind, value: string) => {
    const has = filters()[kind].includes(value);
    set({
      ...filters(),
      [kind]: has ? filters()[kind].filter((v) => v !== value) : [...filters()[kind], value],
    });
  };
  const myTeams = () => {
    const userId = sync.me()?.id ?? '';
    const person = entities.personIdOf(sync.view().board.workspace_id ?? '', userId);
    const groups = detail()
      .teams.filter((team) => team.members.some((member) => member.user_id === userId))
      .map((team) => team.id);
    return person ? [person, ...groups] : groups;
  };
  const keep = (clientOp: string) => added.add(clientOp);
  const shows = (card: CardView) => {
    if (!active()) return true;
    if (card.client_op && added.has(card.client_op)) return true;
    const tags = entities.cardById(card.id) ? entities.tagsOfCard(card.id) : card.tags;
    return matchesFilters(
      entities.cardById(card.id) ?? card,
      tags.map((tag) => tag.id),
      filters(),
      myTeams(),
    );
  };
  /** How many cards wait for a person, whatever is filtered. */
  const needsYou = () =>
    sync.view().cards.filter((card) => {
      const row = entities.cardById(card.id) ?? card;
      return row.needs_you && !row.resolved_at;
    }).length;
  const clear = () => set({ mine: false, needsYou: false, people: [], tags: [], priorities: [] });
  return { filters, active, set, toggle, clear, shows, keep, needsYou };
}

export type BoardFilterState = ReturnType<typeof createBoardFilters>;
