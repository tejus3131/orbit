// `/b/:board`: an entry address, what a notification, a push, a chip or an old
// link carries. It finds the board's workspace and becomes `/w/:ws/b/:board`.
import type { RouteProps } from '@solidjs/router';

import { ByAddress, ToCanonical } from '../../components/frame/ByAddress';
import { StatusPage } from '../../components/StatusPage';
import { boardPath } from '../../lib/nav/addresses';
import { boardPlace } from '../../lib/nav/resolve';
import { useOffline } from '../../lib/use-offline';

export default function BoardEntry(props: RouteProps<'/b/:boardId'>) {
  const offline = useOffline();
  return (
    <ByAddress
      id={props.params.boardId}
      lookup={boardPlace}
      missing="This board doesn't exist, or you can't see it."
      // The same answer the board page gives for a board never saved here.
      unavailable={() =>
        offline() ? (
          <StatusPage
            variant="offline"
            message="This board isn't saved on this device yet, so it can't open offline. Boards you've already opened keep working."
            secondary={{ label: 'Back to Home', href: '/home' }}
          />
        ) : null
      }
    >
      {(place) => <ToCanonical to={boardPath(props.params.boardId, place().workspaceId)} />}
    </ByAddress>
  );
}
