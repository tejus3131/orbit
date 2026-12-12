// Extracted from the dashboard route (card #137): the boards section —
// the header with its syncing chip, the resolved/empty gates, and the
// masonry grid itself. A render-only panel (props in, events out): the
// engine surfaces and the retire confirm state stay in the route, the
// section just reads them through accessors.
import { For, Show } from 'solid-js';

import { BoardsSkeleton } from '../BoardsSkeleton';
import { BoardCard } from './BoardCard';
import type { BoardAccessInfo, BoardSummary } from '../../lib/boards';
import type { DashboardMember } from './dashboard-sync';

export function BoardsMasonry(props: {
  /** The current workspace's name (the header's "Boards · X"). */
  workspaceName: () => string;
  /** Unresolved failures or in-flight ops — the "Syncing" chip. */
  syncing: () => boolean;
  /** The boards stream has answered (live, or a cache-seeded warm open). */
  resolved: () => boolean;
  boards: () => BoardSummary[];
  isTemp: (boardId: string) => boolean;
  access: (boardId: string) => BoardAccessInfo | undefined;
  members: () => DashboardMember[];
  canRetire: (board: BoardSummary) => boolean;
  confirmingId: () => string | null;
  onAskRetire: (boardId: string) => void;
  onRetire: (boardId: string) => void;
}) {
  return (
    <section>
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-xs font-semibold uppercase tracking-wider text-neutral-400">
          Boards · {props.workspaceName()}
        </h2>
        <Show when={props.syncing()}>
          <span class="flex items-center gap-1.5 text-xs text-neutral-400">
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-500" />
            Syncing
          </span>
        </Show>
      </div>

      {/* The loading contract (#234): the skeleton owns the
          unresolved window — the empty state may only paint once
          the boards stream has actually answered (live, or a
          cache-seeded warm open), so "still loading" can never
          read as "no boards". SSR renders the skeleton (the
          engine never subscribes during a document render). */}
      <Show when={props.resolved()} fallback={<BoardsSkeleton />}>
        <Show
          when={props.boards().length > 0}
          fallback={
            <p class="text-sm text-neutral-400">
              No boards in this workspace yet — create your first one above.
            </p>
          }
        >
          {/* Masonry: cards flow into columns, each as tall as its content. */}
          <ul data-boards class="columns-1 gap-3 sm:columns-2 lg:columns-3">
            <For each={props.boards()}>
              {(board) => (
                <BoardCard
                  board={board}
                  isTemp={props.isTemp(board.id)}
                  access={props.access(board.id)}
                  members={props.members()}
                  canRetire={props.canRetire(board)}
                  confirming={props.confirmingId() === board.id}
                  onAskRetire={() => props.onAskRetire(board.id)}
                  onRetire={() => props.onRetire(board.id)}
                />
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </section>
  );
}
