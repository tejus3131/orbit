// Home's "Needs you" (journeys: Home): the bell's unread items as cards, at
// most five. The same rows and read state as the bell; nothing else notifies.
import { For, Show } from 'solid-js';

import { inboxRows } from '../../lib/inbox-rows';
import { isRowSeen, readNotification } from '../../lib/inbox-seen';
import {
  hrefToPath,
  isChatRow,
  notificationHref,
  notificationLine,
} from '../../lib/notification-text';
import { useOffline } from '../../lib/use-offline';
import { Avatar } from '../ui/Avatar';
import { EmptyState } from '../ui/States';
import { FOCUS } from '../ui/styles';
import { Block, LIST } from './Block';
import { shortAge } from '../../lib/inbox-groups';

export function NeedsYou(props: { meId: string | null }) {
  const offline = useOffline();
  // Opening an item reads it, as in the bell. Some lead back to /home, where
  // reading it is all there is to do.
  // An access request stays unread until it is answered, which Home cannot do.
  const read = (row: { id: string; kind: string }) => {
    if (!offline() && row.kind !== 'access_request') readNotification(row.id);
  };
  const rows = () =>
    inboxRows()
      .filter((row) => !isRowSeen(row) && !isChatRow(row))
      .slice(0, 5);
  return (
    <Block title="Needs you">
      <Show
        when={rows().length > 0}
        fallback={<EmptyState icon="check-circle" title="You're caught up" />}
      >
        <ul class={LIST}>
          <For each={rows()}>
            {(row) => {
              const line = () => notificationLine(row, props.meId);
              // The request's stock detail points at the bell's buttons.
              const detail = () => (row.kind === 'access_request' ? row.card_title : line().detail);
              return (
                <li>
                  <a
                    href={hrefToPath(notificationHref(row))}
                    onClick={() => read(row)}
                    class={[
                      'flex items-start gap-orb-3 px-orb-3 py-orb-3 text-orb-base text-orb-text hover:bg-orb-bg-2',
                      FOCUS,
                    ]}
                  >
                    <Avatar name={row.actor_name ?? 'Someone'} />
                    <span class="min-w-0 flex-1">
                      <span class="block">{line().text}</span>
                      <Show when={detail()}>
                        <span class="block truncate text-orb-sm text-orb-text-2">{detail()}</span>
                      </Show>
                    </span>
                    <span class="shrink-0 text-orb-sm text-orb-text-3">
                      {shortAge(row.created_at)}
                    </span>
                  </a>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </Block>
  );
}
