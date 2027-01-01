// `/c/:conversation`: the address a shared link has, which does not name the
// workspace. It finds it and goes on to `/w/:ws/c/:conversation`.
import type { RouteProps } from '@solidjs/router';

import { ByAddress, ToCanonical } from '../../components/frame/ByAddress';
import { conversationPath } from '../../lib/nav/addresses';
import { conversationPlace } from '../../lib/nav/resolve';

export default function ConversationEntry(props: RouteProps<'/c/:channelId'>) {
  return (
    <ByAddress
      id={props.params.channelId}
      lookup={conversationPlace}
      missing="This conversation doesn't exist, or you are not in it."
    >
      {(place) => (
        <ToCanonical to={conversationPath(props.params.channelId, place().workspaceId)} />
      )}
    </ByAddress>
  );
}
