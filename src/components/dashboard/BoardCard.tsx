// Extracted from the dashboard route (card #137): one board card in the
// masonry list — a render-only panel (props in, events out). It resolves
// the board's people from the workspace roster, shows teams then avatars,
// and hands retire up through onAskRetire/onRetire (#268: retire
// replaces delete on the dashboard); the confirm state and the op
// itself stay in the route.
import { For, Show } from 'solid-js';

import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { FOCUS } from '../ui/styles';
import type { BoardAccessInfo, BoardSummary } from '../../lib/boards';
import { boardPath } from '../../lib/nav/addresses';
import { warmBoard } from '../../lib/prefetch';

export function BoardCard(props: {
  board: BoardSummary;
  isTemp: boolean;
  /** The board's owner + explicit members + teams (what the viewer sees). */
  access: BoardAccessInfo | undefined;
  members: {
    user_id: string;
    display_name: string | null;
    email: string | null;
    avatar_url: string | null;
  }[];
  /** The × only exists for the board's owner and workspace admins. */
  canRetire: boolean;
  confirming: boolean;
  onAskRetire: () => void;
  onRetire: () => void;
}) {
  const people = () =>
    (props.access?.users ?? [])
      .map((entry) => props.members.find((m) => m.user_id === entry.userId))
      .filter((member): member is NonNullable<typeof member> => Boolean(member));
  return (
    <li
      class={[
        'group relative rounded-orb-lg border border-orb-line bg-orb-surface text-orb-text',
        {
          'animate-pulse opacity-70': props.isTemp,
          'hover:border-orb-line-2 hover:shadow-orb-1': !props.isTemp,
        },
      ]}
    >
      <Show
        when={!props.isTemp}
        fallback={<p class="p-orb-4 font-medium text-orb-text-3">{props.board.name}</p>}
      >
        <a
          href={boardPath(props.board.id, props.board.workspace_id)}
          class={['flex h-full flex-col rounded-orb-lg p-orb-4', FOCUS]}
          // The dashboard→board journey, extended to any tile the cursor
          // touches (card #139): the snapshot — the big cold cost — warms
          // idle-time while the pointer is over the card.
          onMouseEnter={() => warmBoard(props.board.id)}
        >
          <p class="pr-orb-6 font-medium leading-snug pointer-coarse:pr-11">{props.board.name}</p>
          <Show when={props.board.description}>
            <p class="mt-orb-1 line-clamp-2 text-orb-sm text-orb-text-2 pointer-coarse:pr-11">
              {props.board.description}
            </p>
          </Show>
          {/* Who's on this board: teams first, then people (avatars). */}
          <div class="mt-auto flex flex-wrap items-center gap-orb-2 pt-orb-3 text-orb-xs text-orb-text-2">
            <span class="flex -space-x-0.5">
              <For each={people().slice(0, 5)}>
                {(member) => (
                  <span class="rounded-orb-full ring-2 ring-orb-surface">
                    <Avatar
                      src={member.avatar_url ?? undefined}
                      name={member.display_name ?? member.email ?? 'member'}
                    />
                  </span>
                )}
              </For>
            </span>
            <Show when={people().length > 5}>
              <span>+{people().length - 5}</span>
            </Show>
            <For each={(props.access?.teams ?? []).slice(0, 3)}>
              {(team) => <span class="truncate">@{team.name}</span>}
            </For>
            <Show when={(props.access?.teams.length ?? 0) > 3}>
              <span>+{(props.access?.teams.length ?? 0) - 3}</span>
            </Show>
            <span class="ml-auto text-orb-text-3">
              {new Date(props.board.updated_at).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              })}
            </span>
          </div>
        </a>
      </Show>
      <Show
        when={props.confirming}
        fallback={
          <Show when={props.canRetire}>
            <button
              type="button"
              title="Retire board"
              aria-label={`Retire ${props.board.name}`}
              class={[
                'absolute top-orb-2 right-orb-2 rounded-orb-sm px-orb-2 text-orb-text-3 opacity-0 hover:bg-orb-bg-2 hover:text-orb-text group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:opacity-100',
                FOCUS,
              ]}
              onClick={() => props.onAskRetire()}
            >
              ×
            </button>
          </Show>
        }
      >
        <span class="absolute top-orb-2 right-orb-2">
          <Button
            variant="secondary"
            size="sm"
            // It replaces the × under the keyboard: focus follows.
            ref={(el: HTMLButtonElement) => queueMicrotask(() => el.focus())}
            onClick={(event) => {
              // The card is about to go: move on to its neighbour.
              const card = event.currentTarget.closest('li');
              const next = card?.nextElementSibling ?? card?.previousElementSibling;
              props.onRetire();
              queueMicrotask(() => next?.querySelector('a')?.focus());
            }}
          >
            Retire?
          </Button>
        </span>
      </Show>
    </li>
  );
}
