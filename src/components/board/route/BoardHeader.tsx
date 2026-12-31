// Extracted from the board route (card #137): the board header — the
// back link, rename flow, view-only badge, chat/settings buttons with
// the unread dot, presence avatars, connection chips, the sync status
// chip and the list/card counts. A panel is its own module so the route
// stays a wiring file (L5 rule 6); the JSX is the route's, verbatim —
// every read still happens through the same accessors.
import { For, Show } from 'solid-js';

import { watermarkSeam } from '../../../lib/board-watermarks';
import { presenceColor } from '../../../lib/presence';
import { useOffline } from '../../../lib/use-offline';
import { SyncStatusChip } from '../../SyncStatusChip';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { FOCUS } from '../../ui/styles';
import { FilterButtons } from './BoardFilterBar';
import type { BoardActions } from './create-board-actions';
import type { BoardFilterState } from './create-board-filters';
import type { BoardSync } from './create-board-sync';
import type { BoardTab } from './create-board-ui';

const HEADER_BUTTON = `relative inline-flex size-8 shrink-0 items-center justify-center rounded-orb-sm text-orb-text-3 hover:bg-orb-bg-2 hover:text-orb-text pointer-coarse:size-11 ${FOCUS}`;

export function BoardHeader(props: {
  boardId: string;
  view: BoardSync['view'];
  engine: BoardSync['engine'];
  presence: BoardSync['presence'];
  failures: BoardSync['failures'];
  canEdit: () => boolean;
  panel: () => BoardTab | null;
  openPanel: (tab: BoardTab) => void;
  /** How many cards wait for a person. */
  waiting: () => number;
  chatUnread: () => number;
  setChatUnread: (value: number) => void;
  renamingBoard: () => boolean;
  setRenamingBoard: (value: boolean) => void;
  renameBoard: (name: string) => void;
  filters: BoardFilterState;
  detail: BoardActions['detail'];
  onNewCard: () => void;
}) {
  const offline = useOffline();
  /** Nothing to report but the time: the board's name needs the room more. */
  const allSaved = () =>
    !offline() &&
    props.failures.list().length === 0 &&
    !props.engine.ops().some((op) => op.status === 'inFlight' && !op.remote);
  return (
    <header class="@container flex items-center gap-orb-2 border-b border-orb-line px-orb-3 py-orb-2">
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
              aria-label="Board name"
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
            <h1 class="truncate px-orb-2 py-orb-1 text-orb-lg font-semibold text-orb-text">
              {props.view().board.name || '…'}
            </h1>
          }
        >
          <button
            type="button"
            class={`min-w-0 truncate rounded-orb-sm px-orb-2 py-orb-1 text-orb-lg font-semibold text-orb-text hover:bg-orb-bg-2 ${FOCUS}`}
            title="Rename board"
            onClick={() => props.setRenamingBoard(true)}
          >
            {props.view().board.name || '…'}
          </button>
        </Show>
      </Show>

      {/* Not before the board has answered: until then nobody can edit, and
          "View only" would be a guess. */}
      <Show when={!props.canEdit() && (props.engine.resolved() || props.view().lists.length > 0)}>
        <span
          class="inline-flex shrink-0 items-center gap-orb-1 rounded-orb-full bg-orb-bg-2 px-orb-2 py-0.5 text-orb-xs font-medium text-orb-text-2"
          title={
            offline()
              ? 'You’re offline: editing is back when you reconnect'
              : 'An admin limited your access on this board'
          }
        >
          <Icon name="lock" />
          <span class="@max-2xl:sr-only">{offline() ? 'Offline · read only' : 'View only'}</span>
        </span>
      </Show>

      <span class="flex shrink-0 items-center gap-orb-2 whitespace-nowrap text-orb-xs text-orb-text-3">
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
        <span class={{ '@max-2xl:hidden': allSaved() }}>
          <SyncStatusChip
            pending={() =>
              props.engine.ops().filter((op) => op.status === 'inFlight' && !op.remote).length
            }
            failed={() => props.failures.list().length}
            onOpenFailures={() => props.failures.open()}
            watermark={watermarkSeam(props.boardId)}
          />
        </span>
        <Show when={props.view().lists.length > 0 || props.view().cards.length > 0}>
          <span class="@max-3xl:hidden">
            {props.view().lists.length} lists ·{' '}
            {props.view().cards.filter((c) => !c.resolved_at).length} cards
          </span>
        </Show>
      </span>

      <div class="ml-auto flex shrink-0 items-center gap-orb-1">
        {/* Only while something waits: a calm board has no such button. */}
        <Show when={props.waiting() > 0 || props.panel() === 'needs'}>
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={props.panel() === 'needs' ? 'true' : 'false'}
            title="What waits for a person, to answer right there"
            onClick={() => props.openPanel('needs')}
          >
            <Icon name="warning-circle" />
            <span class="@max-2xl:sr-only">Needs you</span>
            <span class="tabular-nums">{props.waiting()}</span>
          </Button>
        </Show>
        <FilterButtons state={props.filters} detail={props.detail} />
      </div>
      <button
        type="button"
        title="Board chat"
        aria-label={
          props.chatUnread() > 0
            ? `Board chat, ${props.chatUnread() > 9 ? '9+' : props.chatUnread()} unread`
            : 'Board chat'
        }
        aria-pressed={props.panel() === 'chat' ? 'true' : 'false'}
        class={[HEADER_BUTTON, { 'bg-orb-sel text-orb-text': props.panel() === 'chat' }]}
        onClick={() => {
          props.openPanel('chat');
          props.setChatUnread(0);
        }}
      >
        <Icon name="chat-circle" size={20} />
        <Show when={props.chatUnread() > 0}>
          <span class="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-orb-full bg-orb-accent px-1 text-orb-xs font-semibold text-orb-on-accent">
            {props.chatUnread() > 9 ? '9+' : props.chatUnread()}
          </span>
        </Show>
      </button>
      <button
        type="button"
        title="Board settings — name, description, member access"
        aria-label="Board settings"
        aria-pressed={props.panel() === 'settings' ? 'true' : 'false'}
        class={[HEADER_BUTTON, { 'bg-orb-sel text-orb-text': props.panel() === 'settings' }]}
        onClick={() => props.openPanel('settings')}
      >
        <Icon name="gear" size={20} />
      </button>
      <Show when={props.canEdit() && props.view().lists.length > 0}>
        <Button
          size="sm"
          aria-label="Add card"
          title="Add a card with all its details"
          onClick={() => props.onNewCard()}
        >
          <Icon name="plus" />
          <span class="@max-2xl:hidden">Add card</span>
        </Button>
      </Show>
    </header>
  );
}
