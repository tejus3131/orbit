// `/p/:person`: an entry address for a person (their team in one workspace).
// It becomes `/w/:ws/p/:person`.
import type { RouteProps } from '@solidjs/router';

import { ByTeamAddress, ToCanonical } from '../../components/frame/ByAddress';
import { personPath } from '../../lib/nav/addresses';

export default function PersonEntry(props: RouteProps<'/p/:personId'>) {
  return (
    <ByTeamAddress
      id={props.params.personId}
      missing="This person doesn't exist, or you don't share a workspace."
    >
      {(place) => <ToCanonical to={personPath(props.params.personId, place().workspaceId)} />}
    </ByTeamAddress>
  );
}
