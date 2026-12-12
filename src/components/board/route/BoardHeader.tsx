// Extracted from the board route (card #137): the board header — the
// back link, rename flow, view-only badge, chat/settings buttons with
// the unread dot, presence avatars, connection chips, the sync status
// chip and the list/card counts. A panel is its own module so the route
// stays a wiring file (L5 rule 6); the JSX is the route's, verbatim —
// every read still happens through the same accessors.
import { For, Show } from 'solid-js';

import { watermarkSeam } from '../../../lib/board-watermarks';
import { presenceColor } from '../../../lib/presence';
import { HOME, workspacePath } from '../../../lib/nav/addresses';
import { useOffline } from '../../../lib/use-offline';
import { SyncStatusChip } from '../../SyncStatusChip';
import type { BoardSync } from './create-board-sync';

export function BoardHeader(props: {
  boardId: string;
  view: BoardSync['view'];
  engine: BoardSync['engine'];
  presence: BoardSync['presence'];
  failures: BoardSync['failures'];
  canEdit: () => boolean;
  panel: () => 'chat' | 'settings' | null;
  openPanel: (tab: 'chat' | 'settings') => void;
  chatUnread: () => number;
  setChatUnread: (value: number) => void;
  renamingBoard: () => boolean;
  setRenamingBoard: (value: boolean) => void;
  renameBoard: (name: string) => void;
}) {
  const offline = useOffline();
  const backToBoards = () => {
    const workspaceId = props.view().board.workspace_id;
    return workspaceId ? workspacePath(workspaceId) : HOME;
  };
  return (
    <header class="flex items-center gap-3 border-b border-neutral-200 px-4 py-2.5 dark:border-neutral-800">
      <a
        href={backToBoards()}
        class="rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
        title="All boards"
      >
        ←
      </a>

      <Show
        when={!props.renamingBoard()}
        fallback={
          <form
            class="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
              if (name) props.renameBoard(name);
              props.setRenamingBoard(false);
            }}
          >
            <input
              name="name"
              value={props.view().board.name}
              class="max-w-64 py-1 text-base font-semibold"
              autofocus
              onBlur={() => props.setRenamingBoard(false)}
            />
          </form>
        }
      >
        <Show
          when={props.canEdit()}
          fallback={
            <span class="rounded-md px-2 py-1 text-base font-semibold tracking-tight">
              {props.view().board.name || '…'}
            </span>
          }
        >
          <button
            type="button"
            class="rounded-md px-2 py-1 text-base font-semibold tracking-tight hover:bg-neutral-100 dark:hover:bg-neutral-800"
            title="Rename board"
            onClick={() => props.setRenamingBoard(true)}
          >
            {props.view().board.name || '…'}
          </button>
        </Show>
      </Show>

      <Show when={!props.canEdit()}>
        <span
          class="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-500 dark:bg-neutral-800 dark:text-neutral-300"
          title={
            offline()
              ? 'You’re offline: editing is back when you reconnect'
              : 'An admin limited your access on this board'
          }
        >
          {offline() ? '👁 Offline · read only' : '👁 View only'}
        </span>
      </Show>

      <button
        type="button"
        title="Board chat"
        class={`relative rounded-md px-2 py-1 text-sm hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-white ${
          props.panel() === 'chat' ? 'text-indigo-600 dark:text-indigo-400' : 'text-neutral-400'
        }`}
        onClick={() => {
          props.openPanel('chat');
          props.setChatUnread(0);
        }}
      >
        💬
        <Show when={props.chatUnread() > 0}>
          <span class="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-indigo-600 px-1 text-[9px] font-bold text-white">
            {props.chatUnread() > 9 ? '9+' : props.chatUnread()}
          </span>
        </Show>
      </button>
      <button
        type="button"
        title="Board settings — name, description, member access"
        class={`rounded-md px-2 py-1 text-sm hover:bg-neutral-100 hover:text-neutral-900 dark:hover:bg-neutral-800 dark:hover:text-white ${
          props.panel() === 'settings' ? 'text-indigo-600 dark:text-indigo-400' : 'text-neutral-400'
        }`}
        onClick={() => props.openPanel('settings')}
      >
        ⚙
      </button>

      <span class="ml-auto flex items-center gap-2 text-xs text-neutral-400">
        <Show when={props.presence.others().length > 0}>
          <span class="flex -space-x-2">
            <For each={props.presence.others()}>
              {(other) => (
                <span
                  title={other.name}
                  class="flex h-6 w-6 items-center justify-center overflow-hidden rounded-full border-2 border-white text-[10px] font-semibold text-white dark:border-neutral-950"
                  style={{ 'background-color': presenceColor(other.userId) }}
                >
                  <Show when={other.avatarUrl} fallback={other.name.slice(0, 2).toUpperCase()}>
                    {/* crossorigin as in Avatar.tsx: cors mode makes the
                      fetch cacheable by the service worker. */}
                    <img
                      src={other.avatarUrl!}
                      alt={other.name}
                      crossorigin="anonymous"
                      class="h-full w-full object-cover"
                    />
                  </Show>
                </span>
              )}
            </For>
          </span>
        </Show>
        <Show when={props.engine.status() === 'reconnecting'}>
          <span class="flex items-center gap-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-amber-600 dark:bg-amber-950 dark:text-amber-400">
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
            Reconnecting…
          </span>
        </Show>
        {/* A dead live stream with nothing queued: the chip below
            only speaks about changes, so say it here. */}
        <Show when={props.engine.status() === 'offline' && !props.engine.saving()}>
          <span class="rounded-full bg-red-50 px-2 py-0.5 text-red-600 dark:bg-red-950 dark:text-red-400">
            Offline
          </span>
        </Show>
        {/* The sync status chip (#146): the old Syncing pill, Offline
            pill and SyncWatermark merged into one honest chip —
            "N failed" opens the failures tray. The watermark seam (#149)
            wires the chip to this board's stamp; boardless surfaces
            leave it off so the module stays out of their bundles. */}
        <SyncStatusChip
          pending={() =>
            props.engine.ops().filter((op) => op.status === 'inFlight' && !op.remote).length
          }
          failed={() => props.failures.list().length}
          onOpenFailures={() => props.failures.open()}
          watermark={watermarkSeam(props.boardId)}
        />
        <Show when={props.view().lists.length > 0 || props.view().cards.length > 0}>
          <span>
            {props.view().lists.length} lists ·{' '}
            {props.view().cards.filter((c) => !c.resolved_at).length} cards
          </span>
        </Show>
      </span>
    </header>
  );
}
