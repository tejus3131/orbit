// The filter buttons of the search page. They edit the query string: a button
// and what was typed are one state.
import { For, Show, createSignal } from 'solid-js';

import { parseSearch, setFilter, type FilterKey } from '../../lib/search-syntax';
import type { WorkspaceDetail } from '../../lib/workspaces';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Choice';
import { Popover } from '../ui/Popover';
import { Select } from '../ui/Select';

/** A long list gets its own filter box. */
const SEARCHABLE_FROM = 9;

const PRIORITY = [
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'none', label: 'No priority' },
];

type Option = { value: string; label: string };

function FilterMenu(props: {
  label: string;
  options: Option[];
  selected: string[];
  onChange: (values: string[]) => void;
}) {
  const [find, setFind] = createSignal('');
  const has = (value: string) =>
    props.selected.some((v) => v.toLowerCase() === value.toLowerCase());
  const shown = () =>
    props.options.filter((o) => o.label.toLowerCase().includes(find().trim().toLowerCase()));
  return (
    <Popover
      button={props.selected.length ? `${props.label} · ${props.selected.length}` : props.label}
    >
      <Show when={props.options.length >= SEARCHABLE_FROM}>
        <input
          data-orb
          type="search"
          aria-label={`Find a ${props.label.toLowerCase()}`}
          placeholder="Find…"
          class="mb-orb-2 w-full rounded-orb-sm border border-orb-line-2 bg-orb-surface px-orb-2 py-orb-1"
          value={find()}
          onInput={(event) => setFind(event.currentTarget.value)}
        />
      </Show>
      <div class="flex max-h-64 flex-col items-start overflow-y-auto">
        <For each={shown()} fallback={<p class="text-orb-text-3">Nothing to pick</p>}>
          {(option) => (
            <Checkbox
              label={option.label}
              checked={has(option.value)}
              onChange={(checked) =>
                props.onChange(
                  checked
                    ? [...props.selected, option.value]
                    : props.selected.filter((v) => v.toLowerCase() !== option.value.toLowerCase()),
                )
              }
            />
          )}
        </For>
      </div>
    </Popover>
  );
}

export function SearchFilterBar(props: {
  query: string;
  onQuery: (query: string) => void;
  detail: WorkspaceDetail | null;
}) {
  const parsed = () => parseSearch(props.query);
  const set = (key: FilterKey | 'is') => (values: string[]) =>
    props.onQuery(setFilter(props.query, key, values));
  const named = (rows: readonly { name: string }[] | undefined): Option[] =>
    (rows ?? []).map((row) => ({ value: row.name, label: row.name }));
  const people = (): Option[] =>
    (props.detail?.members ?? []).flatMap((m) => {
      const name = m.display_name || m.email;
      return name ? [{ value: name, label: name }] : [];
    });

  return (
    <div class="flex flex-wrap items-center gap-orb-2">
      <div class="w-32">
        <Select
          aria-label="Status"
          value={parsed().is}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'finished', label: 'Finished' },
            { value: 'any', label: 'All cards' },
          ]}
          onChange={(value) => set('is')([value])}
        />
      </div>
      <FilterMenu
        label="Board"
        options={named(props.detail?.boards)}
        selected={parsed().board}
        onChange={set('board')}
      />
      <FilterMenu
        label="Assignee"
        options={[
          { value: 'me', label: 'Me' },
          { value: 'none', label: 'Nobody' },
          ...people(),
          ...named(props.detail?.teams),
        ]}
        selected={parsed().assignee}
        onChange={set('assignee')}
      />
      <FilterMenu
        label="Tag"
        options={[{ value: 'none', label: 'No tags' }, ...named(props.detail?.tags)]}
        selected={parsed().tag}
        // "No tags" and a tag can never both hold: the newest pick wins.
        onChange={(values) =>
          set('tag')(values.at(-1) === 'none' ? ['none'] : values.filter((v) => v !== 'none'))
        }
      />
      <FilterMenu
        label="Priority"
        options={PRIORITY}
        selected={parsed().priority}
        onChange={set('priority')}
      />
      <FilterMenu
        label="Creator"
        options={[{ value: 'me', label: 'Me' }, ...people()]}
        selected={parsed().creator}
        onChange={set('creator')}
      />
      <Show when={props.query.trim()}>
        <Button variant="ghost" onClick={() => props.onQuery('')}>
          Clear all
        </Button>
      </Show>
    </div>
  );
}
