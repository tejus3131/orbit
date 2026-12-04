// Extracted from CardDrawer (card #137): the trail's text — one event
// row to its phrase, with person/tag chips resolving CURRENT names
// (L5 rule 2). Pure functions: the members/tag vocabulary ride in as
// arguments so the reads happen at the same call sites as before.
import { For } from 'solid-js';

import { DescriptionDiffEvent } from '../DescriptionDiffEvent';
import type { CardEventRow } from '../../../lib/boards';
import type { Member } from '../../../lib/workspaces';

/** The actor's display name — the workspace roster first (members can
 *  vanish; the trail must keep naming them), falling back gracefully. */
export const actorName = (members: Member[], actorId: string | null) => {
  if (!actorId) return 'Someone';
  const member = members.find((entry) => entry.user_id === actorId);
  return member?.display_name ?? member?.email?.split('@')[0] ?? 'Someone';
};

/** One referenced entity in an event's detail — NEW rows (0058) carry
 *  {id, name}; OLD rows carry bare name strings, normalized here to
 *  {name} so they keep rendering with their real names, as plain text. */
type EventRef = { id?: string; name?: string | null };
const refItems = (value: unknown): EventRef[] =>
  (Array.isArray(value) ? value : [])
    .filter((item) => item != null)
    .map((item) => (typeof item === 'string' ? { name: item } : (item as EventRef)));

/** A person chip: the CURRENT display name (renames can't stale it),
 *  hover raises the profile card, click opens the profile. */
const personChip = (members: Member[], item: EventRef) => {
  const member = item.id ? members.find((m) => m.user_id === item.id) : undefined;
  const label = member?.display_name ?? member?.email?.split('@')[0] ?? item.name ?? 'someone';
  if (!item.id) return <span class="font-medium">{label}</span>;
  return (
    <span class="orb-mention" data-user-id={item.id}>
      {label}
    </span>
  );
};

/** A tag chip: current name + hover info, click → the tag's search. */
const tagChip = (tags: { id: string; name: string }[], item: EventRef) => {
  const tag = item.id ? tags.find((t) => t.id === item.id) : undefined;
  const label = tag?.name ?? item.name ?? 'tag';
  if (!item.id) return <span class="font-medium">#{label}</span>;
  return (
    <span class="orb-tag-ref" data-tag-id={item.id}>
      #{label}
    </span>
  );
};

export const eventLine = (
  row: CardEventRow,
  members: Member[],
  tags: { id: string; name: string }[],
) => {
  const detail = row.detail ?? {};
  const added = refItems(detail.added);
  const removed = refItems(detail.removed);
  switch (row.kind) {
    case 'created':
      return 'created this card';
    case 'resolved':
      return 'marked this resolved';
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
            added <For each={added}>{(item) => tagChip(tags, item)}</For>
          </>
        ) : null;
      const removedPart =
        removed.length > 0 ? (
          <>
            removed <For each={removed}>{(item) => tagChip(tags, item)}</For>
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
            assigned <For each={added}>{(item) => personChip(members, item)}</For>
          </>
        ) : null;
      const removedPart =
        removed.length > 0 ? (
          <>
            unassigned <For each={removed}>{(item) => personChip(members, item)}</For>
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
