// `/w/:ws/p/:person`: a person in one workspace. This is where their
// per-workspace profile (name, picture, status) overrides their account one.
import type { RouteProps } from '@solidjs/router';
import { Show } from 'solid-js';

import { ByTeamAddress } from '../../../../components/frame/ByAddress';
import { PersonPage } from '../../../../components/profile/PersonPage';
import { StatusPage } from '../../../../components/StatusPage';

export default function PersonRoute(props: RouteProps<'/w/:workspaceId/p/:personId'>) {
  return (
    <ByTeamAddress
      id={props.params.personId}
      missing="This person doesn't exist, or you don't share a workspace."
    >
      {(place) => (
        // A person team of another workspace is not this address.
        <Show
          when={place().workspaceId === props.params.workspaceId && place().userId}
          fallback={<StatusPage variant="404" />}
        >
          {(userId) => (
            <PersonPage
              userId={userId() as string}
              workspaceId={props.params.workspaceId}
              personId={props.params.personId}
            />
          )}
        </Show>
      )}
    </ByTeamAddress>
  );
}
