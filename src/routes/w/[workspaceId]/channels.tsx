// `/w/:ws/channels`: every channel you can see here, to find and join them.
import type { RouteProps } from '@solidjs/router';

import { ChannelsPage } from '../../../components/conversations/ChannelsPage';

export default function ChannelsRoute(props: RouteProps<'/w/:workspaceId/channels'>) {
  return <ChannelsPage workspaceId={props.params.workspaceId} />;
}
