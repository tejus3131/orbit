// Extracted from CardDrawer (card #137): the trail's text — one event
// row to its phrase, with person/tag chips resolving CURRENT names
// (L5 rule 2). #136: the names resolve from the entity store by id at
// render time (ui-data rule 4: store first, the serialized snapshot
// name as fallback — never the reverse). The rows render through
// TimelineRow; the name reads live inside tracked JSX scopes (the
// chips are components — <For>'s callback scope is untracked), so a
// rename repaints the trail in one frame, zero refetches (ui-data
// rule 3).
import { For, Show, createMemo } from 'solid-js';

import { clock, dayLabel } from '../../home/feed';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import type { IconName } from '../../ui/icon-paths';
import type { TrailLine } from './trail';
import { LinkChip } from '../CardMarks';
import { linkKey } from '../../../lib/card-links';
import { DescriptionDiffEvent } from '../DescriptionDiffEvent';
import { useEntities, type EntityStore } from '../../../lib/entity-store';
import type { CardEventRow } from '../../../lib/boards';

/** The actor's display name — the workspace roster first (members can
 *  vanish; the trail must keep naming them), falling back gracefully. */
export const actorName = (entities: EntityStore, actorId: string | null) => {
  if (!actorId) return 'Someone';
  const member = entities.memberByPersonId(actorId);
  return member?.display_name ?? member?.email?.split('@')[0] ?? 'Someone';
};

/** One referenced entity in an event's detail — NEW rows (0058) carry
 *  {id, name}; OLD rows carry bare name strings, normalized here to
 *  {name} so they keep rendering with their real names, as plain text. */
type EventRef = { id?: string; name?: string | null };
export const refItems = (value: unknown): EventRef[] =>
  (Array.isArray(value) ? value : [])
    .filter((item) => item != null)
    .map((item) => (typeof item === 'string' ? { name: item } : (item as EventRef)));

/** A person chip: the CURRENT display name (renames can't stale it),
 *  hover raises the profile card, click opens the profile. A component,
 *  not a helper: its label is read inside its own JSX insert effect
 *  (tracked), which is what makes a store rename repaint the chip —
 *  <For>'s callback scope is untracked, so a plain function call here
 *  would render once and never again (ui-data rule 3). */
const PersonRefChip = (props: { item: EventRef }) => {
  const entities = useEntities();
  const label = () => {
    const member = props.item.id ? entities.memberByPersonId(props.item.id) : undefined;
    const team = props.item.id ? entities.teamById(props.item.id) : undefined;
    return (
      member?.display_name ??
      member?.email?.split('@')[0] ??
      team?.name ??
      props.item.name ??
      'someone'
    );
  };
  const userId = () =>
    props.item.id ? entities.memberByPersonId(props.item.id)?.user_id : undefined;
  return (
    <Show when={userId()} fallback={<span class="font-medium">{label()}</span>}>
      <span class="orb-mention" data-user-id={userId()}>
        {label()}
      </span>
    </Show>
  );
};

/** A tag chip: current name + hover info, click → the tag's search. */
const TagRefChip = (props: { item: EventRef }) => {
  const entities = useEntities();
  const label = () => {
    const tag = props.item.id ? entities.tagById(props.item.id) : undefined;
    return tag?.name ?? props.item.name ?? 'tag';
  };
  return (
    <Show when={props.item.id} fallback={<span class="font-medium">#{label()}</span>}>
      <span class="orb-tag-ref" data-tag-id={props.item.id}>
        #{label()}
      </span>
    </Show>
  );
};

export const eventLine = (row: CardEventRow) => {
  const detail = row.detail ?? {};
  const added = refItems(detail.added);
  const removed = refItems(detail.removed);
  switch (row.kind) {
    case 'created':
      return 'created this card';
    case 'resolved':
      return 'marked this resolved';
    case 'asked':
      return `asked “${String(detail.question ?? '')}”`;
    case 'status_set': {
      const line = String(detail.line ?? '');
      const set = line ? `set the status to “${line}”` : 'cleared the status';
      return detail.needs_you ? `${set} and asked for a person` : set;
    }
    case 'claimed':
      return `started working on this as “${String(detail.label ?? 'an agent')}”`;
    case 'released':
      return `released this from “${String(detail.label ?? 'an agent')}”`;
    case 'link_added':
    case 'link_removed': {
      const url = String(detail.url ?? '');
      const key = linkKey(url);
      if (!key) return 'changed the links';
      return (
        <>
          {row.kind === 'link_added' ? 'added the link' : 'removed the link'}{' '}
          <LinkChip link={{ url, key, title: detail.title as string | undefined }} />
        </>
      );
    }
    case 'unresolved':
      return 'marked this unresolved';
    case 'moved':
      if (detail.reason === 'previous list deleted') {
        return `moved to ${String(detail.to ?? 'a list')} — the previous list no longer exists`;
      }
      return `moved this from ${String(detail.from ?? 'a list')} to ${String(detail.to ?? 'a list')}`;
    case 'renamed':
      return `renamed this from “${String(detail.from ?? '')}” to “${String(detail.to ?? '')}”`;
    case 'priority': {
      const to = detail.to as string | null | undefined;
      return to ? (
        <>
          set priority to{' '}
          <span class="orb-prio-ref" data-priority={to} title={`All cards with ${to} priority`}>
            {to}
          </span>
        </>
      ) : (
        'cleared the priority'
      );
    }
    case 'tags': {
      const addedPart =
        added.length > 0 ? (
          <>
            added{' '}
            <For each={added}>
              {(item) => (
                <>
                  <TagRefChip item={item} />{' '}
                </>
              )}
            </For>
          </>
        ) : null;
      const removedPart =
        removed.length > 0 ? (
          <>
            removed{' '}
            <For each={removed}>
              {(item) => (
                <>
                  <TagRefChip item={item} />{' '}
                </>
              )}
            </For>
          </>
        ) : null;
      return addedPart || removedPart ? (
        <>
          {addedPart}
          {addedPart && removedPart ? ' · ' : ''}
          {removedPart}
        </>
      ) : (
        'changed tags'
      );
    }
    case 'assignees': {
      const addedPart =
        added.length > 0 ? (
          <>
            assigned{' '}
            <For each={added}>
              {(item) => (
                <>
                  <PersonRefChip item={item} />{' '}
                </>
              )}
            </For>
          </>
        ) : null;
      const removedPart =
        removed.length > 0 ? (
          <>
            unassigned{' '}
            <For each={removed}>
              {(item) => (
                <>
                  <PersonRefChip item={item} />{' '}
                </>
              )}
            </For>
          </>
        ) : null;
      return addedPart || removedPart ? (
        <>
          {addedPart}
          {addedPart && removedPart ? ' · ' : ''}
          {removedPart}
        </>
      ) : (
        'changed assignees'
      );
    }
    case 'description':
      return typeof detail.from === 'string' && typeof detail.to === 'string' ? (
        <DescriptionDiffEvent from={detail.from} to={detail.to} />
      ) : (
        'updated the description'
      );
    case 'mentioned': {
      // A chat message or comment cited this card — the trail links
      // back to the exact message (mention backlinks, 0062).
      const snippet = String(detail.snippet ?? '');
      if (String(detail.where ?? '') === 'chat') {
        return (
          <>
            mentioned this in the{' '}
            <a
              class="orb-backlink"
              href={`/b/${String(detail.board_id ?? '')}?chat=${String(detail.message_id ?? '')}`}
              title={snippet}
            >
              #{String(detail.board_name ?? 'a board')} chat
            </a>
          </>
        );
      }
      if (String(detail.where ?? '') === 'description') {
        return (
          <>
            mentioned this in{' '}
            <a
              class="orb-backlink"
              href={`/b/${String(detail.board_id ?? '')}?card=${String(detail.card_id ?? '')}&event=description`}
              title={snippet}
            >
              #{String(detail.card_title ?? 'a card')}'s description
            </a>
          </>
        );
      }
      return (
        <>
          mentioned this in a comment on{' '}
          <a
            class="orb-backlink"
            href={`/b/${String(detail.board_id ?? '')}?card=${String(detail.card_id ?? '')}&comment=${String(detail.comment_id ?? '')}`}
            title={snippet}
          >
            #{String(detail.card_title ?? 'a card')}
          </a>
        </>
      );
    }
    default:
      return row.kind;
  }
};

const ICONS: Record<string, IconName> = {
  created: 'plus',
  resolved: 'check-circle',
  unresolved: 'arrows-clockwise',
  asked: 'warning-circle',
  status_set: 'info',
  claimed: 'robot',
  released: 'robot',
  link_added: 'link',
  link_removed: 'link',
  moved: 'kanban',
  priority: 'flag',
  tags: 'tag',
  assignees: 'user',
  mentioned: 'chat-circle',
};

/** One line of the trail. The name reads happen inside tracked JSX scopes, so
 *  a store rename repaints the row in one frame, zero refetches (ui-data
 *  rule 3). */
export function TimelineRow(props: { line: TrailLine; meId: string | null }) {
  const entities = useEntities();
  // Every new event makes new lines: an open diff outlives that.
  const row = createMemo(() => props.line.row);
  const member = () => (row().actor_id ? entities.memberByPersonId(row().actor_id!) : undefined);
  const mine = () => member()?.user_id === props.meId;
  const who = () => {
    const name = actorName(entities, row().actor_id);
    if (!row().agent) return mine() ? 'You' : name;
    return mine() ? 'Your agent' : `${name}’s agent`;
  };
  return (
    <li data-event-kind={row().kind} data-timeline-row class="text-orb-sm text-orb-text-2">
      <Show when={props.line.day}>
        <h3 class="pb-orb-1 pt-orb-4 text-orb-xs font-semibold text-orb-text-3">
          {dayLabel(row().created_at)}
        </h3>
      </Show>
      <Show when={props.line.lead}>
        <div class="flex items-center gap-orb-2 pb-orb-1 pt-orb-2">
          <Avatar
            name={actorName(entities, row().actor_id)}
            src={member()?.avatar_url ?? undefined}
            size={20}
          />
          <span class="min-w-0 truncate font-medium text-orb-text">
            <Show when={member()} fallback={who()}>
              <span class="orb-mention" data-user-id={member()!.user_id}>
                {who()}
              </span>
            </Show>
          </span>
          <Show when={row().agent && row().connection_name}>
            <span
              class="min-w-0 truncate text-orb-xs text-orb-text-3"
              title={`Through the connection “${row().connection_name}”`}
            >
              {row().connection_name}
            </span>
          </Show>
          <time
            class="ml-auto shrink-0 text-orb-xs text-orb-text-3"
            datetime={row().created_at}
            title={new Date(row().created_at).toLocaleString()}
          >
            {clock(row().created_at)}
          </time>
        </div>
      </Show>
      <div
        class="flex items-start gap-orb-2 py-0.5 leading-relaxed"
        title={new Date(row().created_at).toLocaleString()}
      >
        <span class="mt-0.5 flex w-5 shrink-0 justify-center text-orb-text-3">
          <Icon name={ICONS[row().kind] ?? 'pencil-simple'} />
        </span>
        <div class="min-w-0 flex-1 break-words first-letter:uppercase">
          {eventLine(row())}
          <Show when={props.line.count > 1 && row().kind === 'mentioned'}>
            <span class="text-orb-text-3"> {props.line.count} times</span>
          </Show>
        </div>
      </div>
    </li>
  );
}
