// Home's "Needs you" (journeys: Home): the cards that wait for the reader,
// answered here, then the bell's other unread items, at most five of each.
import { For, Show, createSignal, onSettled } from 'solid-js';
import { useNavigate } from '@solidjs/router';

import { waitingCards } from '../../lib/activity';
import { boardPath } from '../../lib/nav/addresses';
import { createWaitingCards } from '../../lib/waiting-cards';
import { WaitingCard } from '../board/WaitingCard';
import { Button } from '../ui/Button';

import { inboxRows } from '../../lib/inbox-rows';
import { isRowSeen, readNotification } from '../../lib/inbox-seen';
import { hrefToPath, isChatRow, notificationHref } from '../../lib/notification-place';
import { notificationLine } from '../../lib/notification-text';
import { useOffline } from '../../lib/use-offline';
import { Avatar } from '../ui/Avatar';
import { FOCUS } from '../ui/styles';
import { Block, BlockFailure, LIST, createBlockRead } from './Block';
import { shortAge } from '../../lib/inbox-groups';

export function NeedsYou(props: { meId: string | null }) {
  const offline = useOffline();
  const navigate = useNavigate();
  // A card that starts or stops waiting changes these rows, so they say when
  // to read again.
  const waiting = createBlockRead(
    () =>
      inboxRows()
        .filter((row) => row.kind === 'waiting' && !isRowSeen(row))
        .map((row) => row.id)
        .join(),
    () => waitingCards(),
  );
  const { cards, mark } = createWaitingCards(waiting.data, waiting.retry);
  const [all, setAll] = createSignal(false);
  const shown = () => (all() ? cards() : cards().slice(0, 5));
  // A notice brings a new card at once; coming back to the tab catches the rest.
  onSettled(() => {
    const back = () => {
      if (document.visibilityState === 'visible') waiting.retry();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  });
  // Opening an item reads it, as in the bell. Some lead back to /home, where
  // reading it is all there is to do.
  // An access request stays unread until it is answered, which Home cannot do.
  const read = (row: { id: string; kind: string }) => {
    if (!offline() && row.kind !== 'access_request') readNotification(row.id);
  };
  const rows = () =>
    inboxRows()
      // A waiting card stands above; its row says it only when that read failed.
      .filter(
        (row) => !isRowSeen(row) && !isChatRow(row) && (row.kind !== 'waiting' || waiting.failed()),
      )
      .slice(0, 5);
  return (
    <Block title="Needs you">
      <BlockFailure
        when={waiting.failed()}
        what="the cards that wait for you"
        onRetry={waiting.retry}
      />
      <Show when={cards().length > 0}>
        <ul class={`mb-orb-3 ${LIST}`}>
          <For each={shown()} keyed={(card) => card.id}>
            {(card) => (
              <WaitingCard
                card={card()}
                where={card().board_name}
                canEdit={card().can_edit && !offline()}
                onOpen={() => navigate(`${boardPath(card().board_id)}?card=${card().id}`)}
                onMark={(change) => mark(card().id, change)}
              />
            )}
          </For>
        </ul>
        <Show when={cards().length > shown().length}>
          <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
            Show {cards().length - shown().length} more
          </Button>
        </Show>
      </Show>
      <Show
        when={rows().length > 0}
        fallback={
          <Show when={waiting.settled() && cards().length === 0}>
            <p class={`${LIST} px-orb-4 py-orb-3 text-orb-md text-orb-text-2`}>You're caught up.</p>
          </Show>
        }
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
                      'flex items-start gap-orb-3 rounded-[inherit] px-orb-4 py-orb-3 text-orb-base text-orb-text hover:bg-orb-bg-2',
                      FOCUS,
                    ]}
                  >
                    <span class="flex" data-user-id={row.actor_id ?? undefined}>
                      <Avatar
                        name={row.actor_name ?? 'Someone'}
                        src={row.actor_photo ?? undefined}
                      />
                    </span>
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
