// Extracted from the dashboard route (card #137): one board card in the
// masonry list — a render-only panel (props in, events out). It resolves
// the board's people from the workspace roster, shows teams then avatars,
// and hands retire up through onAskRetire/onRetire (#268: retire
// replaces delete on the dashboard); the confirm state and the op
// itself stay in the route.
import { For, Show } from 'solid-js';

import { Avatar } from '../Avatar';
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
        'group relative mb-3 break-inside-avoid rounded-2xl border border-neutral-200 bg-white p-4 transition dark:border-neutral-800 dark:bg-neutral-900',
        {
          'animate-pulse opacity-70': props.isTemp,
          'hover:border-indigo-300 hover:shadow-sm dark:hover:border-indigo-700': !props.isTemp,
        },
      ]}
    >
      <Show
        when={!props.isTemp}
        fallback={<p class="font-medium text-neutral-400">{props.board.name}</p>}
      >
        <a
          href={boardPath(props.board.id, props.board.workspace_id)}
          class="block"
          // The dashboard→board journey, extended to any tile the cursor
          // touches (card #139): the snapshot — the big cold cost — warms
          // idle-time while the pointer is over the card.
          onMouseEnter={() => warmBoard(props.board.id)}
        >
          <p class="font-medium leading-snug">{props.board.name}</p>
          <Show when={props.board.description}>
            <p class="mt-1.5 line-clamp-3 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
              {props.board.description}
            </p>
          </Show>
          {/* Who's on this board: teams first, then people (avatars). */}
          <div class="mt-3 flex flex-wrap items-center gap-1.5">
            <For each={(props.access?.teams ?? []).slice(0, 3)}>
              {(team) => (
                <span class="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                  @{team.name}
                </span>
              )}
            </For>
            <Show when={(props.access?.teams.length ?? 0) > 3}>
              <span class="text-[10px] text-neutral-400">
                +{(props.access?.teams.length ?? 0) - 3}
              </span>
            </Show>
            <span class="flex -space-x-1.5">
              <For each={people().slice(0, 5)}>
                {(member) => (
                  <span
                    class="rounded-full ring-2 ring-white dark:ring-neutral-900"
                    title={member.display_name ?? member.email ?? 'member'}
                  >
                    <Avatar
                      src={member.avatar_url}
                      name={member.display_name}
                      email={member.email}
                      size="sm"
                    />
                  </span>
                )}
              </For>
              <Show when={people().length > 5}>
                <span class="flex h-7 w-7 items-center justify-center rounded-full bg-neutral-200 text-[10px] font-semibold text-neutral-600 ring-2 ring-white dark:bg-neutral-700 dark:text-neutral-200 dark:ring-neutral-900">
                  +{people().length - 5}
                </span>
              </Show>
            </span>
          </div>
          <p class="mt-2 text-[11px] text-neutral-400">
            updated{' '}
            {new Date(props.board.updated_at).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            })}
          </p>
        </a>
      </Show>
      <Show
        when={props.confirming}
        fallback={
          <Show when={props.canRetire}>
            <button
              type="button"
              title="Retire board"
              class="absolute right-3 top-3 hidden rounded-md px-1.5 text-neutral-300 hover:text-amber-500 group-hover:block dark:text-neutral-600"
              onClick={() => props.onAskRetire()}
            >
              ×
            </button>
          </Show>
        }
      >
        <button
          type="button"
          class="absolute right-3 top-3 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-600 dark:bg-amber-950 dark:text-amber-400"
          onClick={() => props.onRetire()}
        >
          Retire?
        </button>
      </Show>
    </li>
  );
}
