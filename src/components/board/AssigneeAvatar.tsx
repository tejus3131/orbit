// An assignee is a team: one person's own, or a group (ADR-0031). The
// roster answers for people, the entity store for groups.
import { Avatar } from '../Avatar';
import { useEntities } from '../../lib/entity-store';
import type { Member } from '../../lib/workspaces';

export function useAssigneeName() {
  const entities = useEntities();
  return (teamId: string, members: Member[]): string => {
    const member = members.find((m) => m.person_id === teamId);
    if (member) return member.display_name ?? member.email ?? 'member';
    return entities.teamById(teamId)?.name ?? 'a former member';
  };
}

export function AssigneeAvatar(props: { teamId: string; members: Member[] }) {
  const nameOf = useAssigneeName();
  const member = () => props.members.find((m) => m.person_id === props.teamId);
  return (
    <span
      class="flex rounded-orb-full"
      data-user-id={member()?.user_id}
      data-team-id={member() ? undefined : props.teamId}
    >
      <Avatar
        src={member()?.avatar_url}
        name={member()?.display_name ?? nameOf(props.teamId, props.members)}
        email={member()?.email}
        size="sm"
      />
    </span>
  );
}
