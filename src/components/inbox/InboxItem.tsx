// One thing in the inbox. It expands where it is before you decide anything
// (journeys: Notifications, K3).
import { For, Show } from 'solid-js';

import { crowdLine, shortAge, type InboxGroup } from '../../lib/inbox-groups';
import { isRowSeen } from '../../lib/inbox-seen';
import { inviteTokenOf } from '../../lib/invite-link';
import { notificationLine } from '../../lib/notification-text';
import type { NotificationRow } from '../../lib/notifications';
import { AccessRequestActions, InviteActions } from '../AccessRequestActions';
import { Avatar } from '../ui/Avatar';
import { Button, IconButton } from '../ui/Button';
import { FOCUS } from '../ui/styles';

export type InboxActions = {
  meId: () => string | null;
  offline: () => boolean;
  toggle: (group: InboxGroup) => void;
  read: (group: InboxGroup) => void;
  unread: (group: InboxGroup) => void;
  goTo: (row: NotificationRow) => void;
  inviteAnswer: (row: NotificationRow) => 'accepted' | 'declined' | null;
  answerInvite: (row: NotificationRow, state: 'accepted' | 'declined') => void;
};

export function InboxItem(props: { group: InboxGroup; open: boolean; actions: InboxActions }) {
  const latest = () => props.group.rows[0]!;
  const line = (row: NotificationRow) => notificationLine(row, props.actions.meId());
  const title = () => crowdLine(props.group) ?? line(latest()).text;
  const isNew = () => props.group.rows.some((row) => !isRowSeen(row));
  let main!: HTMLButtonElement;
  /** Marking removes the button pressed, maybe the item: focus stays nearby. */
  const keepFocus = (run: () => void) => {
    const panel = main.closest('aside')!;
    const items = () => [...panel.querySelectorAll<HTMLElement>('[data-inbox-item]')];
    const at = items().indexOf(main);
    run();
    requestAnimationFrame(() => {
      if (panel.contains(document.activeElement)) return;
      (items()[at] ?? items().at(-1) ?? panel).focus();
    });
  };
  return (
    <li class={['px-orb-3 py-orb-2', { 'bg-orb-bg-1': props.open }]}>
      <div class="flex items-start gap-orb-2">
        <span class="pt-1">
          <Avatar name={latest().actor_name ?? 'Someone'} size={24} />
        </span>
        <button
          ref={main}
          type="button"
          data-inbox-item
          aria-expanded={props.open ? 'true' : 'false'}
          class={['min-w-0 flex-1 rounded-orb-sm py-0.5 text-left', FOCUS]}
          onClick={() => props.actions.toggle(props.group)}
        >
          <span
            class={[
              'block text-orb-md',
              isNew() ? 'font-semibold text-orb-text' : 'text-orb-text-2',
            ]}
          >
            {title()}
          </span>
          <span class="block truncate text-orb-sm text-orb-text-3">
            {[
              line(latest()).detail,
              props.group.rows.length > 1 && `${props.group.rows.length} updates`,
              shortAge(latest().created_at),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </button>
        <Show when={isNew()}>
          <span aria-hidden="true" class="mt-2.5 size-2 shrink-0 rounded-orb-full bg-orb-accent" />
          <Show when={!props.actions.offline()}>
            <IconButton
              icon="check"
              size="sm"
              label="Mark as read"
              title="Mark as read"
              onClick={() => keepFocus(() => props.actions.read(props.group))}
            />
          </Show>
        </Show>
      </div>

      {/* Answers stay one press away, expanded or not. */}
      <Show when={latest().kind === 'access_request'}>
        <div class="pt-orb-2 pl-8">
          <AccessRequestActions row={latest()} />
        </div>
      </Show>
      <Show when={latest().kind === 'invite' && inviteTokenOf(latest())}>
        <div class="pt-orb-2 pl-8">
          <InviteActions
            row={latest()}
            done={props.actions.inviteAnswer(latest())}
            onDone={(state) => props.actions.answerInvite(latest(), state)}
          />
        </div>
      </Show>

      <Show when={props.open}>
        <div class="flex flex-col gap-orb-2 pt-orb-2 pl-8">
          {/* One event with nothing to quote is already said by the title. */}
          <Show when={props.group.rows.length > 1 || latest().body}>
            <ul class="flex flex-col gap-orb-2">
              <For each={props.group.rows} keyed={(row) => row.id}>
                {(entry) => {
                  const row = () => entry();
                  return (
                    <li class="border-l-2 border-orb-line pl-orb-2 text-orb-sm">
                      <span class="text-orb-text-2">
                        {line(row()).text} · {shortAge(row().created_at)}
                      </span>
                      <Show when={row().body && row().kind !== 'invite'}>
                        <span class="block break-words whitespace-pre-wrap text-orb-text">
                          {row().body}
                        </span>
                      </Show>
                    </li>
                  );
                }}
              </For>
            </ul>
          </Show>
          <div class="flex gap-orb-2">
            <Button variant="secondary" size="sm" onClick={() => props.actions.goTo(latest())}>
              Go to it
            </Button>
            <Show when={!isNew() && !props.actions.offline()}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => keepFocus(() => props.actions.unread(props.group))}
              >
                Mark unread
              </Button>
            </Show>
          </div>
        </div>
      </Show>
    </li>
  );
}
