// Extracted from the search route (card #137): the filter bar — the
// search input and the tag/priority/status/board/assignee/creator
// dropdowns with the Reset button. Render-only (props in, events out):
// every filter's state lives in the route, beside the search effect
// that consumes it; the panel hands each change up through on*.
import { Show } from 'solid-js';

import { FilterDropdown } from '../FilterDropdown';
import { OfflineNote } from '../OfflineNote';
import type { WorkspaceDetail } from '../../lib/workspaces';

const PRIORITIES = ['', 'urgent', 'high', 'medium', 'low'];

export type SearchResolved = 'unresolved' | 'resolved' | 'both';

export function SearchFilterBar(props: {
  offline: boolean;
  query: () => string;
  onQuery: (value: string) => void;
  /** The workspace roster — tags, boards and people for the dropdowns. */
  detail: () => WorkspaceDetail | null;
  selectedTags: () => string[];
  onTags: (next: string[]) => void;
  priorities: () => string[];
  onPriorities: (next: string[]) => void;
  resolved: () => SearchResolved;
  onResolved: (next: SearchResolved) => void;
  boards: () => string[];
  onBoards: (next: string[]) => void;
  assignees: () => string[];
  onAssignees: (next: string[]) => void;
  creators: () => string[];
  onCreators: (next: string[]) => void;
  /** Any filter deviates from the default — the Reset button shows. */
  untagged: () => boolean;
  onReset: () => void;
}) {
  return (
    <div class="mt-6 flex flex-col gap-3">
      <div class="flex flex-col gap-1">
        <input
          type="search"
          placeholder="Search title, description, or #number…"
          disabled={props.offline}
          class="w-full"
          value={props.query()}
          onInput={(event) => props.onQuery(event.currentTarget.value)}
        />
        <OfflineNote label="Search needs a connection" />
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <FilterDropdown
          label="Tags"
          items={(props.detail()?.tags ?? []).map((tag) => ({
            value: tag.id,
            label: `#${tag.name}`,
          }))}
          selected={props.selectedTags()}
          onChange={props.onTags}
          searchable
        />
        <FilterDropdown
          label="Priority"
          items={PRIORITIES.filter(Boolean).map((value) => ({ value, label: value }))}
          leading={[{ value: '__none', label: 'No priority' }]}
          selected={props.priorities()}
          onChange={props.onPriorities}
        />
        <FilterDropdown
          label="Status"
          items={[
            { value: 'unresolved', label: 'Unresolved' },
            { value: 'resolved', label: 'Resolved' },
            { value: 'both', label: 'Both' },
          ]}
          leading={[]}
          selected={[props.resolved()]}
          onChange={(next) => props.onResolved((next[0] as SearchResolved) ?? 'unresolved')}
        />
        <FilterDropdown
          label="Board"
          items={(props.detail()?.boards ?? []).map((board) => ({
            value: board.id,
            label: board.name,
          }))}
          selected={props.boards()}
          onChange={props.onBoards}
          searchable
        />
        <FilterDropdown
          label="Assignee"
          items={[
            ...(props.detail()?.members ?? []).map((member) => ({
              value: member.person_id,
              label: member.display_name ?? member.email ?? 'member',
            })),
            ...(props.detail()?.teams ?? []).map((team) => ({
              value: team.id,
              label: `${team.name} · team`,
            })),
          ]}
          leading={[{ value: '__none', label: 'Unassigned' }]}
          selected={props.assignees()}
          onChange={props.onAssignees}
          searchable
        />
        <FilterDropdown
          label="Creator"
          items={(props.detail()?.members ?? []).map((member) => ({
            value: member.person_id,
            label: member.display_name ?? member.email ?? 'member',
          }))}
          selected={props.creators()}
          onChange={props.onCreators}
          searchable
        />
        <Show
          when={
            props.untagged() ||
            props.selectedTags().length > 0 ||
            props.priorities().length > 0 ||
            props.assignees().length > 0 ||
            props.creators().length > 0 ||
            props.boards().length > 0 ||
            props.resolved() !== 'unresolved'
          }
        >
          <button
            type="button"
            class="text-xs font-medium text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300"
            onClick={() => props.onReset()}
          >
            Reset
          </button>
        </Show>
      </div>
    </div>
  );
}
