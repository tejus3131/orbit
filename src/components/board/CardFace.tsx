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

import { Avatar } from '../Avatar';
import { PriorityPill } from '../PriorityPill';
import { TagChip } from '../TagChip';
import { unseenCount } from '../../lib/seen';
import { useEntities } from '../../lib/entity-store';
import type { CardView } from '../../lib/boards';
import type { Member } from '../../lib/workspaces';

export function CardFace(props: { card: CardView; members: Member[]; onOpenDetails?: () => void }) {
  const entities = useEntities();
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
  return (
    <>
      <p class="pr-5">{card().title}</p>
      <div class="mt-1 flex flex-wrap items-center gap-1">
        <Show when={card().priority}>{(priority) => <PriorityPill priority={priority()} />}</Show>
        <For each={tags().slice(0, 3)}>
          {(tag) => <TagChip tagId={tag.id} fallbackName={tag.name} />}
        </For>
        <span class="flex -space-x-1.5">
          <For each={card().assignees.slice(0, 4)}>
            {(userId) => {
              const member = () => props.members.find((m) => m.user_id === userId);
              return (
                <span
                  class="rounded-full ring-1 ring-white dark:ring-neutral-900"
                  title={`Assigned to ${member()?.display_name ?? userId}`}
                >
                  <Avatar
                    src={member()?.avatar_url}
                    name={member()?.display_name}
                    email={member()?.email}
                    size="sm"
                  />
                </span>
              );
            }}
          </For>
          <Show when={card().assignees.length > 4}>
            <span class="flex h-7 w-7 items-center justify-center rounded-full bg-neutral-200 text-[10px] font-semibold text-neutral-600 ring-1 ring-white dark:bg-neutral-700 dark:text-neutral-200 dark:ring-neutral-900">
              +{card().assignees.length - 4}
            </span>
          </Show>
        </span>
      </div>
      <Show when={card().description}>
        <button
          type="button"
          class="mt-1 text-[11px] font-medium text-neutral-400 hover:text-indigo-500 dark:hover:text-indigo-400"
          onClick={(event) => {
            event.stopPropagation();
            props.onOpenDetails?.();
          }}
        >
          ☰ Details
        </button>
      </Show>
      <Show when={unseen() > 0}>
        <span
          title="New comments — open the card to clear"
          class="mt-1.5 inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
        >
          💬 {unseen()} new
        </span>
      </Show>
    </>
  );
}
