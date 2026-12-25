// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
//
// The card face reads the ENTITY STORE by id (#134 phase 2, the
// canonical-test surface from docs/architecture/ui-data.md): the card's
// title, priority, stats and tags resolve through the store's one
// reference, so a change to the row repaints the face in the frame the
// write lands — the view slice threaded as a prop is only the fallback
// for the two moments the store cannot have the row: a cold paint
// before any snapshot carrying the card has merged, and a provisional
// (temp-id) row the store never carries until the echo. Store first,
// snapshot fallback — never the reverse.
import { For, Show } from 'solid-js';

import { ClaimMark, LinkChip, NeedsYouMark, useLiveClaim } from './CardMarks';
import { AssigneeAvatar, useAssigneeName } from './AssigneeAvatar';
import { Icon } from '../ui/Icon';
import { PriorityPill } from '../PriorityPill';
import { TagChip } from '../TagChip';
import { unseenCount } from '../../lib/seen';
import { useEntities } from '../../lib/entity-store';
import type { CardView } from '../../lib/boards';
import type { Member } from '../../lib/workspaces';

export function CardFace(props: { card: CardView; members: Member[] }) {
  const entities = useEntities();
  const assigneeName = useAssigneeName();
  const durable = () => entities.cardById(props.card.id);
  const card = () => durable() ?? props.card;
  // The chip ids derive from the links when the store has the row (the
  // same snapshot delivered both), from the slice when it does not —
  // the chips resolve their NAMES from the store either way (phase 1).
  const tags = () => (durable() ? entities.tagsOfCard(props.card.id) : props.card.tags);
  // The unseen badge reads the store's counter row (#134 closeout, the
  // ADR-7 `card_counters` entity) — the ONE reference for comment stats.
  // The slice answers only for the cold-paint instant before any
  // snapshot carrying the card has merged; the per-device seen half
  // stays in lib/seen.ts (read state is not a server entity).
  const unseen = () => {
    const count = entities.counterByCard(props.card.id)?.comment_count ?? props.card.comment_count;
    return unseenCount({ ...card(), comment_count: count });
  };
  const claim = useLiveClaim(() => card().claim);
  // A card cached before links existed has none.
  const links = () => card().links ?? [];
  const comments = () =>
    entities.counterByCard(props.card.id)?.comment_count ?? props.card.comment_count;
  return (
    <>
      <p class="break-words pr-orb-5 text-orb-base text-orb-text">{card().title}</p>
      <Show when={card().status_line}>
        {(line) => (
          <p data-status-line class="mt-orb-1 break-words text-orb-sm text-orb-text-2">
            {line()}
          </p>
        )}
      </Show>
      <div class="mt-orb-2 flex flex-wrap items-center gap-orb-2 text-orb-xs text-orb-text-3 empty:hidden">
        <Show when={card().needs_you}>
          <NeedsYouMark />
        </Show>
        <For each={tags().slice(0, 3)}>
          {(tag) => <TagChip tagId={tag.id} fallbackName={tag.name} />}
        </For>
        <Show when={tags().length > 3}>
          <span>+{tags().length - 3}</span>
        </Show>
        <For each={links().slice(0, 2)}>{(link) => <LinkChip link={link} />}</For>
        <Show when={links().length > 2}>
          <span title="More links on the card">+{links().length - 2}</span>
        </Show>
        <Show when={claim()}>{(held) => <ClaimMark claim={held()} />}</Show>
      </div>
      {/* One line that never wraps: what every card has, always in one place. */}
      <div
        data-card-foot
        class="mt-orb-2 flex items-center gap-orb-2 text-orb-xs whitespace-nowrap text-orb-text-3"
      >
        <Show when={card().number}>
          {(number) => <span class="tabular-nums">#{number()}</span>}
        </Show>
        <Show when={card().priority}>{(priority) => <PriorityPill priority={priority()} />}</Show>
        <span class="ml-auto flex shrink-0 items-center gap-orb-2">
          <Show
            when={unseen() > 0}
            fallback={
              <Show when={comments() > 0}>
                <span class="flex items-center gap-orb-1 tabular-nums" title="Comments">
                  <Icon name="chat-circle" />
                  {comments()}
                </span>
              </Show>
            }
          >
            <span
              title="New comments — open the card to clear"
              class="inline-flex items-center gap-orb-1 rounded-orb-full bg-orb-accent px-orb-2 py-0.5 font-medium text-orb-on-accent"
            >
              <Icon name="chat-circle" />
              {unseen()} new
            </span>
          </Show>
          <span class="flex -space-x-1.5 empty:hidden">
            <For each={card().assignees.slice(0, 3)}>
              {(teamId) => (
                <span
                  class="rounded-orb-full ring-2 ring-orb-surface"
                  title={`Assigned to ${assigneeName(teamId, props.members)}`}
                >
                  <AssigneeAvatar teamId={teamId} members={props.members} />
                </span>
              )}
            </For>
            <Show when={card().assignees.length > 3}>
              <span class="flex h-7 w-7 items-center justify-center rounded-orb-full bg-orb-bg-2 font-medium text-orb-text-2 ring-2 ring-orb-surface">
                +{card().assignees.length - 3}
              </span>
            </Show>
          </span>
        </span>
      </div>
    </>
  );
}
