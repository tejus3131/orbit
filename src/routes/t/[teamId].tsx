// `/t/:team`: an entry address, where an @team mention lands. It becomes
// `/w/:ws/t/:team`.
import type { RouteProps } from '@solidjs/router';

import { ByTeamAddress, ToCanonical } from '../../components/frame/ByAddress';
import { teamPath } from '../../lib/nav/addresses';

export default function TeamEntry(props: RouteProps<'/t/:teamId'>) {
  return (
    <ByTeamAddress id={props.params.teamId} missing="This team doesn't exist, or you can't see it.">
      {(place) => <ToCanonical to={teamPath(props.params.teamId, place().workspaceId)} />}
    </ByTeamAddress>
  );
}
