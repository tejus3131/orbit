// The one way a person, team, card, board, list, tag or priority appears in
// text and on cards (#264), so the same thing looks the same everywhere.
import { Match, Switch, type ParentProps } from 'solid-js';

import { Avatar } from './Avatar';
import type { TagHue } from './Badge';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';
import { FOCUS } from './styles';

export type Priority = 'low' | 'medium' | 'high' | 'urgent';

export type Entity =
  | { kind: 'person'; label: string; src?: string; id?: string }
  | { kind: 'team' | 'card' | 'board' | 'list'; label: string; id?: string }
  | { kind: 'tag'; label: string; hue: TagHue; id?: string }
  | { kind: 'priority'; level: Priority };

const ICON: Record<'team' | 'card' | 'board' | 'list', IconName> = {
  team: 'users',
  card: 'check-circle',
  board: 'kanban',
  list: 'list',
};

const PRIORITY: Record<Priority, { label: string; class: string }> = {
  low: { label: 'Low', class: 'text-orb-text-2' },
  medium: { label: 'Medium', class: 'text-orb-info' },
  high: { label: 'High', class: 'text-orb-warning' },
  urgent: { label: 'Urgent', class: 'text-orb-danger' },
};

const CHIP =
  'inline-flex min-h-6 max-w-full items-center gap-orb-1 rounded-orb-xs bg-orb-bg-2 px-1.5 py-0.5 text-orb-sm font-medium text-orb-text no-underline';

function Content(props: { entity: Entity }) {
  return (
    <Switch>
      <Match when={props.entity.kind === 'person' && props.entity}>
        {(person) => (
          <>
            <span aria-hidden="true" class="-ml-0.5 inline-flex">
              <Avatar name={person().label} src={person().src} size={20} />
            </span>
            <span class="truncate">{person().label}</span>
          </>
        )}
      </Match>
      <Match when={props.entity.kind === 'tag' && props.entity}>
        {(tag) => (
          <>
            <span
              class="size-2 shrink-0 rounded-orb-full"
              style={{ 'background-color': `var(--orb-tag-${tag().hue})` }}
            />
            <span class="truncate">{tag().label}</span>
          </>
        )}
      </Match>
      <Match when={props.entity.kind === 'priority' && props.entity}>
        {(priority) => (
          <span class={['inline-flex items-center gap-orb-1', PRIORITY[priority().level].class]}>
            <Icon name="flag" />
            {PRIORITY[priority().level].label}
          </span>
        )}
      </Match>
      <Match
        when={
          (props.entity.kind === 'team' ||
            props.entity.kind === 'card' ||
            props.entity.kind === 'board' ||
            props.entity.kind === 'list') &&
          props.entity
        }
      >
        {(other) => (
          <>
            <Icon name={ICON[other().kind]} />
            <span class="truncate">{other().label}</span>
          </>
        )}
      </Match>
    </Switch>
  );
}

/** With its `id` (an account's for a person) it opens the hover card. */
function whose(entity: Entity) {
  const id = 'id' in entity ? entity.id : undefined;
  return {
    'data-user-id': entity.kind === 'person' ? id : undefined,
    'data-team-id': entity.kind === 'team' ? id : undefined,
    'data-card-id': entity.kind === 'card' ? id : undefined,
    'data-board-id': entity.kind === 'board' ? id : undefined,
    'data-tag-id': entity.kind === 'tag' ? id : undefined,
  };
}

/** With `href` it is a link; without, plain text. A child (`ChipRemove`) stands
 *  beside the link, in the same chip. */
export function EntityChip(props: ParentProps<{ entity: Entity; href?: string }>) {
  return (
    <Switch
      fallback={
        <span {...whose(props.entity)} class={CHIP}>
          <Content entity={props.entity} />
          {props.children}
        </span>
      }
    >
      <Match when={'children' in props && props.href}>
        <span {...whose(props.entity)} class={[CHIP, 'hover:bg-orb-sel']}>
          <a
            href={props.href}
            class={`inline-flex min-w-0 items-center gap-orb-1 rounded-orb-xs ${FOCUS}`}
          >
            <Content entity={props.entity} />
          </a>
          {props.children}
        </span>
      </Match>
      <Match when={props.href}>
        <a {...whose(props.entity)} href={props.href} class={[CHIP, 'hover:bg-orb-sel', FOCUS]}>
          <Content entity={props.entity} />
        </a>
      </Match>
    </Switch>
  );
}
