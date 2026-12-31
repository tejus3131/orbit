// The filter controls in the board header, and the chips row under it that
// says what is being filtered (W3).
import { For, Match, Show, Switch } from 'solid-js';

import { Avatar } from '../../Avatar';
import { PRIORITIES, PriorityPill } from '../../PriorityPill';
import { TagChip } from '../../TagChip';
import { Button } from '../../ui/Button';
import { Checkbox } from '../../ui/Choice';
import { Icon } from '../../ui/Icon';
import { Popover } from '../../ui/Popover';
import { FOCUS } from '../../ui/styles';
import type { FilterKind } from '../../../lib/board-filters';
import type { BoardActions } from './create-board-actions';
import type { BoardFilterState } from './create-board-filters';

type Option = { kind: FilterKind; value: string; label: string; src?: string | null };

function options(detail: ReturnType<BoardActions['detail']>): [string, Option[]][] {
  return [
    [
      'People',
      [
        ...detail.members.map((member) => ({
          kind: 'people' as const,
          value: member.person_id,
          label: member.display_name ?? member.email ?? 'member',
          src: member.avatar_url,
        })),
        ...detail.teams.map((team) => ({
          kind: 'people' as const,
          value: team.id,
          label: team.name,
        })),
      ],
    ],
    [
      'Tags',
      detail.tags.map((tag) => ({ kind: 'tags' as const, value: tag.id, label: `#${tag.name}` })),
    ],
    [
      'Priority',
      PRIORITIES.map((value) => ({
        kind: 'priorities' as const,
        value,
        label: value[0]!.toUpperCase() + value.slice(1),
      })),
    ],
  ];
}

/** A person, tag or priority as it looks on a card. */
function Label(props: { option: Option }) {
  return (
    <Switch>
      <Match when={props.option.kind === 'people'}>
        <Avatar src={props.option.src} name={props.option.label} size="xs" />
        <span class="min-w-0 truncate">{props.option.label}</span>
      </Match>
      <Match when={props.option.kind === 'tags'}>
        <TagChip tagId={props.option.value} fallbackName={props.option.label.slice(1)} />
      </Match>
      <Match when={props.option.kind === 'priorities'}>
        <PriorityPill priority={props.option.value} size="md" />
      </Match>
    </Switch>
  );
}

export function FilterButtons(props: { state: BoardFilterState; detail: BoardActions['detail'] }) {
  const toggleMine = () =>
    props.state.set({ ...props.state.filters(), mine: !props.state.filters().mine });
  return (
    <>
      {/* In a narrow header the board's name needs the room: Mine lives in the popover. */}
      <span class="@max-2xl:hidden">
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={props.state.filters().mine ? 'true' : 'false'}
          title="Only cards assigned to me or my teams"
          onClick={toggleMine}
        >
          <Icon name={props.state.filters().mine ? 'check' : 'user'} />
          Mine
        </Button>
      </span>
      <Popover
        variant="ghost"
        size="sm"
        label="Filter cards"
        button={
          <>
            <Icon name="funnel" />
            <span class="@max-2xl:sr-only">Filter</span>
          </>
        }
      >
        <div class="flex max-h-[60vh] flex-col gap-orb-3 overflow-y-auto">
          <div class="@2xl:hidden">
            <Checkbox label="Mine" checked={props.state.filters().mine} onChange={toggleMine} />
          </div>
          <For each={options(props.detail())}>
            {([title, list]) => (
              <Show when={list.length > 0}>
                <fieldset class="flex flex-col items-start gap-orb-1">
                  <legend class="text-orb-sm text-orb-text-2">{title}</legend>
                  <For each={list}>
                    {(option) => (
                      <Checkbox
                        label={<Label option={option} />}
                        checked={props.state.filters()[option.kind].includes(option.value)}
                        onChange={() => props.state.toggle(option.kind, option.value)}
                      />
                    )}
                  </For>
                </fieldset>
              </Show>
            )}
          </For>
        </div>
      </Popover>
    </>
  );
}

export function FilterChips(props: { state: BoardFilterState; detail: BoardActions['detail'] }) {
  const chosen = () =>
    options(props.detail())
      .flatMap(([, list]) => list)
      .filter((option) => props.state.filters()[option.kind].includes(option.value));
  // A link can name a tag or person that is gone: say so, and let it be removed.
  // Not before the workspace has loaded, when nothing is known yet.
  const unknown = () => {
    if (props.detail().members.length === 0) return [];
    const known = new Set(
      options(props.detail())
        .flatMap(([, list]) => list)
        .map((option) => option.value),
    );
    return (['people', 'tags', 'priorities'] as const).flatMap((kind) =>
      props.state
        .filters()
        [kind].filter((value) => !known.has(value))
        .map((value) => ({ kind, value })),
    );
  };
  return (
    <Show when={props.state.active()}>
      <div class="flex shrink-0 flex-wrap items-center gap-orb-2 border-b border-orb-line px-orb-4 py-orb-2 text-orb-sm text-orb-text-2">
        <span>Showing</span>
        <Show when={props.state.filters().mine}>
          <Chip
            label="Mine"
            onRemove={() => props.state.set({ ...props.state.filters(), mine: false })}
          />
        </Show>
        <For each={chosen()}>
          {(option) => (
            <Chip
              label={option.label}
              onRemove={() => props.state.toggle(option.kind, option.value)}
            />
          )}
        </For>
        <For each={unknown()}>
          {(filter) => (
            <Chip
              label="Unknown filter"
              onRemove={() => props.state.toggle(filter.kind, filter.value)}
            />
          )}
        </For>
        <Button variant="ghost" size="sm" onClick={() => props.state.clear()}>
          Clear
        </Button>
      </div>
    </Show>
  );
}

function Chip(props: { label: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Remove filter ${props.label}`}
      class={`inline-flex min-h-6 items-center gap-orb-1 rounded-orb-xs bg-orb-sel px-1.5 font-medium text-orb-text pointer-coarse:min-h-11 ${FOCUS}`}
      onClick={() => props.onRemove()}
    >
      {props.label}
      <Icon name="x" />
    </button>
  );
}
