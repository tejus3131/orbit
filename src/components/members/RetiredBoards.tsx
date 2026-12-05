// The retired-boards list (#268): workspace settings' "Retired boards"
// section — read-only, off-the-dashboard boards, one Revive button per
// row. Modeled on TeamsSection's decommissioned list (dashed rows,
// admin-gated restore); a panel is its own module so the members route
// stays a wiring file (L5 rule 6).
import { For, Show, createSignal } from 'solid-js';

import { reviveBoard } from '../../lib/boards';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';

export function RetiredBoards(props: {
  /** The workspace's retired boards (name + when, from the live detail). */
  boards: { id: string; name: string; retired_at: string }[];
  /** Revive is the retire right (#268): ws owners/admins. */
  admin: boolean;
  /** Relay the revive so open workspace surfaces move it back in one
   *  frame — the members page's generic relay author path. */
  onRelay: (payload: WorkspaceOpPayload) => void;
}) {
  const offline = useOffline();
  const [reviving, setReviving] = createSignal<string | null>(null);
  const [note, setNote] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const revive = async (board: { id: string; name: string }) => {
    if (reviving()) return;
    setReviving(board.id);
    setError(null);
    try {
      await reviveBoard(board.id);
      setNote(`“${board.name}” is back on the dashboard — everything it kept is there.`);
      props.onRelay({ kind: 'board-revived', boardId: board.id, name: board.name });
    } catch (cause) {
      setError(errorMessage(cause, 'Could not revive that board'));
    }
    setReviving(null);
  };

  return (
    <Show when={props.boards.length > 0}>
      <section class="mt-8">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
          Retired boards <OfflineNote />
        </h2>
        <p class="mb-3 mt-1 text-xs text-neutral-400">
          Retired boards are read-only and off the dashboard — their cards, chat and history are
          kept. Links and mentions still open them; reviving puts one back.
        </p>
        <Show when={note()}>
          <p class="mb-2 text-xs text-emerald-600 dark:text-emerald-400">{note()}</p>
        </Show>
        <Show when={error()}>
          <p class="mb-2 text-xs text-red-600 dark:text-red-400">{error()}</p>
        </Show>
        <ul class="flex flex-col gap-1.5">
          <For each={props.boards}>
            {(board) => (
              <li class="flex items-center justify-between gap-3 rounded-xl border border-dashed border-neutral-300 px-4 py-2 text-sm dark:border-neutral-700">
                <span class="min-w-0 truncate text-neutral-500 dark:text-neutral-400">
                  {board.name}
                  <span class="ml-2 text-xs text-neutral-400">
                    retired{' '}
                    {new Date(board.retired_at).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </span>
                </span>
                <Show
                  when={props.admin}
                  fallback={<span class="text-xs text-neutral-300 dark:text-neutral-600">—</span>}
                >
                  <button
                    type="button"
                    disabled={offline() || reviving() === board.id}
                    class="shrink-0 rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-500 hover:border-indigo-400 hover:text-indigo-600 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-400"
                    onClick={() => void revive(board)}
                  >
                    {reviving() === board.id ? 'Reviving…' : 'Revive'}
                  </button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  );
}
