// One thing in the inbox: who, what and where, in their own words. One press
// opens exactly that and reads it. Only a question is answered here.
import { Show } from 'solid-js';

import { crowdLine, shortAge, type InboxGroup } from '../../lib/inbox-groups';
import { isRowSeen } from '../../lib/inbox-seen';
import { inviteTokenOf } from '../../lib/invite-link';
import { hrefToPath, notificationHref } from '../../lib/notification-place';
import { aboutOf, notificationLine } from '../../lib/notification-text';
import type { NotificationRow } from '../../lib/notifications';
import { AccessRequestActions, InviteActions } from '../AccessRequestActions';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';

export type InboxActions = {
  meId: () => string | null;
  offline: () => boolean;
  open: (group: InboxGroup) => void;
  read: (group: InboxGroup) => void;
  unread: (group: InboxGroup) => void;
  inviteAnswer: (row: NotificationRow) => 'accepted' | 'declined' | null;
  answerInvite: (row: NotificationRow, state: 'accepted' | 'declined') => void;
};

const MARK = `grid size-7 shrink-0 place-items-center rounded-orb-full hover:bg-orb-sel pointer-coarse:size-11 ${FOCUS}`;

export function InboxItem(props: { group: InboxGroup; actions: InboxActions }) {
  const latest = () => props.group.rows[0]!;
  const line = () => notificationLine(latest(), props.actions.meId());
  const title = () => crowdLine(props.group, props.actions.meId()) ?? line().text;
  const about = () => {
    const thing = aboutOf(latest());
    const more = props.group.rows.length > 1 ? `${props.group.rows.length} updates` : '';
    return [thing === line().detail ? '' : thing, more].filter(Boolean).join(' · ');
  };
  const isNew = () => props.group.rows.some((row) => !isRowSeen(row));
  const open = (event: MouseEvent) => {
    // A new tab or window is the browser's to open.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    props.actions.open(props.group);
  };
  return (
    <li data-inbox-row class="group/row relative px-orb-2 py-0.5">
      <div class="flex items-start rounded-orb-md hover:bg-orb-bg-2">
        <a
          href={hrefToPath(notificationHref(latest()))}
          data-inbox-item
          class={['flex min-w-0 flex-1 gap-orb-3 rounded-orb-md p-orb-2', FOCUS]}
          onClick={open}
        >
          <span class="pt-0.5" data-user-id={latest().actor_id ?? undefined}>
            <Avatar
              name={latest().actor_name ?? 'Someone'}
              src={latest().actor_photo ?? undefined}
              size={32}
            />
          </span>
          <span class="min-w-0 flex-1">
            <span class="flex items-baseline gap-orb-2">
              <span
                class={[
                  'min-w-0 flex-1 text-orb-md break-words',
                  isNew() ? 'font-semibold text-orb-text' : 'text-orb-text-2',
                ]}
              >
                {title()}
              </span>
              <span class="shrink-0 text-orb-sm text-orb-text-3">
                {shortAge(latest().created_at)}
              </span>
            </span>
            <Show when={line().detail}>
              <span
                class={[
                  'line-clamp-2 text-orb-md break-words',
                  isNew() ? 'text-orb-text' : 'text-orb-text-2',
                ]}
              >
                {line().detail}
              </span>
            </Show>
            <Show when={about()}>
              <span class="block truncate text-orb-sm text-orb-text-3">{about()}</span>
            </Show>
          </span>
        </a>
        <span class="w-9 shrink-0 pt-orb-1 pointer-coarse:w-11">
          <Show
            when={isNew()}
            fallback={
              <Show when={!props.actions.offline()}>
                <button
                  type="button"
                  aria-label="Mark as unread"
                  title="Mark as unread"
                  class={[
                    MARK,
                    'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden',
                  ]}
                  onClick={() => props.actions.unread(props.group)}
                >
                  <span class="size-2 rounded-orb-full border border-orb-text-3" />
                </button>
              </Show>
            }
          >
            <Show
              when={!props.actions.offline()}
              fallback={
                <span class="grid size-7 place-items-center">
                  <span class="size-2 rounded-orb-full bg-orb-accent" />
                </span>
              }
            >
              <button
                type="button"
                aria-label="Mark as read"
                title="Mark as read"
                class={['group/mark', MARK]}
                onClick={() => props.actions.read(props.group)}
              >
                <span class="size-2 rounded-orb-full bg-orb-accent group-hover/mark:hidden" />
                <span class="hidden group-hover/mark:block">
                  <Icon name="check" />
                </span>
              </button>
            </Show>
          </Show>
        </span>
      </div>

      <Show when={latest().kind === 'access_request'}>
        <div class="pt-orb-1 pb-orb-2 pl-[52px]">
          <AccessRequestActions row={latest()} />
        </div>
      </Show>
      <Show when={latest().kind === 'invite' && inviteTokenOf(latest())}>
        <div class="pt-orb-1 pb-orb-2 pl-[52px]">
          <InviteActions
            row={latest()}
            done={props.actions.inviteAnswer(latest())}
            onDone={(state) => props.actions.answerInvite(latest(), state)}
          />
        </div>
      </Show>
    </li>
  );
}
