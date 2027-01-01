// `/w/:ws/c/:conversation`: a direct message or a channel.
import type { RouteProps } from '@solidjs/router';

import { ConversationPage } from '../../../../components/conversations/ConversationPage';

export default function ConversationRoute(props: RouteProps<'/w/:workspaceId/c/:channelId'>) {
  return <ConversationPage workspaceId={props.params.workspaceId} id={props.params.channelId} />;
}
