import { createMemo } from 'solid-js';

import { getMe } from '../../lib/auth';
import { useEntities } from '../../lib/entity-store';

/** Me, as a person of this workspace: what channels list. */
export function useMyPerson(workspaceId: () => string): () => string | null {
  const entities = useEntities();
  const me = createMemo(() => getMe());
  return () =>
    entities.membersOfWorkspace(workspaceId()).find((member) => member.user_id === me()?.id)
      ?.person_id ?? null;
}
