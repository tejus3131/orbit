// `/p/:person`: a person in one workspace.
import type { RouteProps } from '@solidjs/router';
import { Show } from 'solid-js';

import { ByTeamAddress } from '../../components/frame/ByAddress';
import { PersonPage } from '../../components/profile/PersonPage';
import { StatusPage } from '../../components/StatusPage';

export default function PersonRoute(props: RouteProps<'/p/:personId'>) {
  return (
    <ByTeamAddress
      id={props.params.personId}
      missing="This person doesn't exist, or you don't share a workspace."
    >
      {(place) => (
        <Show when={place().userId} fallback={<StatusPage variant="404" />}>
          {(userId) => <PersonPage userId={userId()} workspaceId={place().workspaceId} />}
        </Show>
      )}
    </ByTeamAddress>
  );
}
