// The bell's panel: a glance on the right that sits on top of the work and
// never dims it (journeys: Where things live; Notifications, K2).
import { For, Show, onSettled } from 'solid-js';

import { INBOX_FILTERS, groupRows, matchesFilter, type InboxFilter } from '../../lib/inbox-groups';
import { isRowSeen } from '../../lib/inbox-seen';
import { isChatRow } from '../../lib/notification-text';
import type { NotificationRow } from '../../lib/notifications';
import { Button, IconButton } from '../ui/Button';
import { Skeleton, Spinner } from '../ui/Feedback';
import { Icon } from '../ui/Icon';
import { EmptyState, ErrorState } from '../ui/States';
import { FOCUS } from '../ui/styles';
import { InboxItem, type InboxActions } from './InboxItem';

/** What the panel keeps between openings, so it comes back as you left it. */
export type InboxView = {
  all: boolean;
  filter: InboxFilter;
  open: string | null;
  /** Opened this visit: read now, but listed under Unread so nothing jumps. */
  kept: string[];
  chat: boolean;
};

export default function InboxPanel(props: {
  rows: NotificationRow[];
  ready: boolean;
  failed: boolean;
  onRetry: () => void;
  view: InboxView;
  onView: (view: Partial<InboxView>) => void;
  actions: InboxActions;
  onReadAll: () => void;
  onClose: () => void;
  more: { can: boolean; loading: boolean; load: () => void };
}) {
  let panel!: HTMLElement;
  const loud = () => props.rows.filter((row) => !isChatRow(row));
  const anyNew = () => loud().some((row) => !isRowSeen(row));
  // An item you expanded or declined is read, but stays where it is.
  const inTab = (rows: NotificationRow[]) =>
    groupRows(rows.filter((row) => matchesFilter(row, props.view.filter))).filter(
      (group) =>
        props.view.all ||
        props.view.kept.includes(group.key) ||
        group.rows.some((row) => !isRowSeen(row)),
    );
  const items = () => inTab(loud());
  const chat = () => inTab(props.rows.filter(isChatRow));

  const step = (event: KeyboardEvent) => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const target = event.target as HTMLElement;
    // The kind picker keeps its own arrows.
    if (!by || !(target === panel || target.matches('[data-inbox-item]'))) return;
    const all = [...panel.querySelectorAll<HTMLButtonElement>('[data-inbox-item]')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = all[at < 0 ? 0 : at + by];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
  // Answering, marking or a live update can remove the focused control: focus
  // moves to the item now in its place, never back to the page.
  onSettled(() => {
    panel.focus();
    const rows = () => [...panel.querySelectorAll<HTMLElement>('[data-inbox-row]')];
    let held: Element | null = null;
    let at = -1;
    const hold = (event: Event) => {
      held = event.target as Element;
      at = rows().findIndex((row) => row.contains(held));
    };
    const letGo = (event: Event) => {
      if (!panel.contains(event.target as Node)) held = null;
    };
    const observer = new MutationObserver(() => {
      if (!held || held.isConnected || document.activeElement !== document.body) return;
      const row = at < 0 ? undefined : (rows()[at] ?? rows().at(-1));
      (row?.querySelector<HTMLElement>('[data-inbox-item]') ?? panel).focus();
    });
    observer.observe(panel, { childList: true, subtree: true });
    panel.addEventListener('focusin', hold);
    document.addEventListener('pointerdown', letGo, true);
    return () => {
      observer.disconnect();
      panel.removeEventListener('focusin', hold);
      document.removeEventListener('pointerdown', letGo, true);
    };
  });

  const tab = (all: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={props.view.all === all ? 'true' : 'false'}
      class={[
        'h-(--orb-control-sm) rounded-orb-sm px-orb-3 text-orb-sm font-medium pointer-coarse:min-h-11',
        props.view.all === all ? 'bg-orb-sel text-orb-text' : 'text-orb-text-2 hover:bg-orb-bg-2',
        FOCUS,
      ]}
      onClick={() => props.onView({ all, open: null, kept: [] })}
    >
      {label}
    </button>
  );

  return (
    <aside
      ref={panel}
      tabindex={-1}
      aria-label="Notifications"
      class="fixed top-12 right-0 bottom-0 z-[60] flex w-full flex-col border-l border-orb-line bg-orb-surface text-left shadow-orb-2 outline-none min-[440px]:w-[440px]"
      onKeyDown={step}
    >
      <header class="flex flex-col gap-orb-2 border-b border-orb-line px-orb-3 py-orb-2">
        <div class="flex items-center gap-orb-2">
          <h2 class="flex-1 text-orb-lg font-semibold text-orb-text">Notifications</h2>
          <Show when={anyNew() && !props.actions.offline()}>
            <Button variant="ghost" size="sm" onClick={() => props.onReadAll()}>
              Mark all read
            </Button>
          </Show>
          <IconButton icon="x" label="Close" size="sm" onClick={() => props.onClose()} />
        </div>
        <div class="flex items-center gap-orb-1">
          {tab(false, 'Unread')}
          {tab(true, 'All')}
          <label class="ml-auto">
            <span class="sr-only">Kind</span>
            <select
              class={[
                'h-(--orb-control-sm) rounded-orb-sm border border-orb-line bg-orb-surface px-orb-2 text-orb-sm text-orb-text-2 pointer-coarse:min-h-11 pointer-coarse:text-base',
                FOCUS,
              ]}
              value={props.view.filter}
              onChange={(event) =>
                props.onView({ filter: event.currentTarget.value as InboxFilter, open: null })
              }
            >
              <For each={INBOX_FILTERS}>
                {(entry) => <option value={entry.id}>{entry.label}</option>}
              </For>
            </select>
          </label>
        </div>
      </header>

      <Show when={props.actions.offline()}>
        <p class="flex items-center gap-orb-2 border-b border-orb-line bg-orb-bg-1 px-orb-3 py-orb-2 text-orb-sm text-orb-text-2">
          <Icon name="wifi-slash" />
          Offline. Showing what was saved on this device.
        </p>
      </Show>

      <div class="min-h-0 flex-1 overflow-y-auto">
        <Show
          when={props.ready || props.rows.length > 0}
          fallback={
            <Show
              when={!props.failed}
              fallback={
                <div class="p-orb-3">
                  <ErrorState
                    title="Couldn’t load your notifications"
                    body="Nothing is lost. Try again."
                    onRetry={() => props.onRetry()}
                  />
                </div>
              }
            >
              <div class="flex flex-col gap-orb-3 p-orb-3">
                <Skeleton class="h-10 w-full" />
                <Skeleton class="h-10 w-full" />
                <Skeleton class="h-10 w-full" />
              </div>
            </Show>
          }
        >
          <Show
            when={items().length > 0}
            fallback={
              <Show
                when={props.view.filter === 'all'}
                fallback={
                  <EmptyState
                    icon="funnel"
                    title="Nothing of this kind"
                    action={
                      <Button variant="secondary" onClick={() => props.onView({ filter: 'all' })}>
                        Show everything
                      </Button>
                    }
                  />
                }
              >
                <Show
                  when={props.view.all}
                  fallback={
                    <EmptyState
                      icon="check-circle"
                      title="You’re all caught up"
                      action={
                        <Button variant="secondary" onClick={() => props.onView({ all: true })}>
                          Show all
                        </Button>
                      }
                    />
                  }
                >
                  <EmptyState
                    icon="bell"
                    title="Nothing yet"
                    body="Mentions, assignments, requests and invites land here."
                  />
                </Show>
              </Show>
            }
          >
            <ul class="divide-y divide-orb-line">
              <For each={items()} keyed={(group) => group.key}>
                {(group) => (
                  <InboxItem
                    group={group()}
                    open={props.view.open === group().key}
                    actions={props.actions}
                  />
                )}
              </For>
            </ul>
          </Show>

          {/* Chat is quiet: no sound, not in the badge, one press away. */}
          <Show when={chat().length > 0}>
            <div class="border-t border-orb-line">
              <button
                type="button"
                aria-expanded={props.view.chat ? 'true' : 'false'}
                class={[
                  'flex w-full items-center gap-orb-2 px-orb-3 py-orb-2 text-orb-sm font-medium text-orb-text-2 hover:bg-orb-bg-2 pointer-coarse:min-h-11',
                  FOCUS,
                ]}
                onClick={() => props.onView({ chat: !props.view.chat })}
              >
                <Icon name="chat-circle" />
                <span class="flex-1 text-left">Chat activity · {chat().length}</span>
                <Icon name="caret-down" />
              </button>
              <Show when={props.view.chat}>
                <ul class="divide-y divide-orb-line border-t border-orb-line">
                  <For each={chat()} keyed={(group) => group.key}>
                    {(group) => (
                      <InboxItem
                        group={group()}
                        open={props.view.open === group().key}
                        actions={props.actions}
                      />
                    )}
                  </For>
                </ul>
              </Show>
            </div>
          </Show>

          <Show when={!props.actions.offline() && props.more.can}>
            <div class="flex justify-center border-t border-orb-line p-orb-3">
              <Show when={!props.more.loading} fallback={<Spinner label="Loading older" />}>
                <Button variant="ghost" size="sm" onClick={() => props.more.load()}>
                  Load older notifications
                </Button>
              </Show>
            </div>
          </Show>
        </Show>
      </div>
    </aside>
  );
}
