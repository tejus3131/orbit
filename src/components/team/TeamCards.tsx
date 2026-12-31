// The team's own open cards: assigned to the team itself, on boards the reader
// can open.
import { Show } from 'solid-js';

import { teamCards } from '../../lib/profile-view';
import { useOffline } from '../../lib/use-offline';
import { createBlockRead } from '../home/Block';
import { RowsLoading } from '../members/EntityPage';
import { OpenCards } from '../members/OpenCards';
import { OfflineNote } from '../OfflineNote';
import { PanelBoundary } from '../PanelBoundary';
import { ErrorState } from '../ui/States';

export function TeamCards(props: { teamId: string; workspaceId: string }) {
  const offline = useOffline();
  const read = createBlockRead(
    () => props.teamId,
    (id) => teamCards(id),
  );
  return (
    <PanelBoundary name="team-cards" route="team">
      <OpenCards
        cards={read.data()}
        workspaceId={props.workspaceId}
        empty="No open cards you can see are assigned to this team."
        waiting={
          <Show when={read.failed()} fallback={<RowsLoading count={3} />}>
            <Show
              when={offline()}
              fallback={
                <ErrorState
                  title="Couldn't load the cards"
                  body="Your work is safe. Try again in a moment."
                  onRetry={read.retry}
                />
              }
            >
              <OfflineNote label="The team's cards need a connection" />
            </Show>
          </Show>
        }
      />
    </PanelBoundary>
  );
}
