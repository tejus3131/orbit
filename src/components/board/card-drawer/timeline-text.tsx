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

import { AgentBadge } from '../message-parts';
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

export const timeAgo = (iso: string) => {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** One trail row: the name reads (actor via actorName, refs via the
 *  chip components) happen inside tracked JSX scopes, so a store
 *  rename repaints the row in one frame, zero refetches (ui-data
 *  rule 3). The row prop is the presentational fallback (rule 4), the
 *  same shape CardFace's slice rides in on. */
export function TimelineRow(props: { row: CardEventRow }) {
  const entities = useEntities();
  const actor = createMemo(() => actorName(entities, props.row.actor_id));
  const actorAccount = () =>
    props.row.actor_id ? entities.memberByPersonId(props.row.actor_id)?.user_id : undefined;
  return (
    <li
      data-event-kind={props.row.kind}
      data-timeline-row
      class="relative text-xs leading-relaxed text-neutral-500 dark:text-neutral-400"
    >
      <span class="absolute -left-[17px] top-1.5 h-1.5 w-1.5 rounded-full bg-neutral-300 dark:bg-neutral-600" />
      <Show
        when={actorAccount()}
        fallback={<span class="font-medium text-neutral-700 dark:text-neutral-200">{actor()}</span>}
      >
        <span class="orb-mention" data-user-id={actorAccount()}>
          {actor()}
        </span>
      </Show>{' '}
      {eventLine(props.row)}
      <Show when={props.row.agent}>
        <span class="ml-1">
          <AgentBadge text="via agent" connection={props.row.connection_name} />
        </span>
      </Show>
      <span class="ml-1 text-[10px] text-neutral-400">{timeAgo(props.row.created_at)}</span>
    </li>
  );
}
