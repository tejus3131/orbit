// MembersList tests — the surface switch (#134 slice 3): the roster
// resolves its rows from the entity store by workspace (one reference),
// with the snapshot slice threaded as a prop only for the cold paint
// before any workspace detail has merged. One store write repaints the
// list; no prop change, no refetch.
import { describe, expect, it } from 'vitest';
import { render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { MembersList } from './MembersList';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import type { Member } from '../../lib/workspaces';

const member = (id: string, role: Member['role']): Member => ({
  user_id: id,
  person_id: id,
  role,
  display_name: id.toUpperCase(),
  username: id,
  email: `${id}@x.dev`,
  avatar_url: null,
  created_at: '2026-01-01',
});

const harness = (slice: Member[]) => {
  const store = createEntityStore();
  const utils = render(() => (
    <EntityContext value={store}>
      <MembersList
        workspaceId="ws1"
        members={slice}
        meId="me"
        isAdmin={() => true}
        isOwner={() => true}
        onError={() => {}}
        onRunOp={() => {}}
      />
    </EntityContext>
  ));
  return { store, ...utils };
};

describe('MembersList (#134 surface switch)', () => {
  it('paints the slice when the store has no rows yet (cold paint)', () => {
    const h = harness([member('u1', 'admin')]);
    expect(h.container.textContent).toContain('U1');
    h.unmount();
  });

  it('the store roster wins once one exists — a write repaints in the same pass', () => {
    const h = harness([member('u1', 'admin')]);
    h.store.ingestWorkspaceDetail({
      workspace: { id: 'ws1', name: 'WS', invite_domains: [], board_creation: 'team_admins' },
      myRole: 'owner',
      members: [member('u1', 'admin'), member('u2', 'member')],
      invites: [],
      boards: [],
      access: {},
      tags: [],
      teams: [],
      deactivatedTeams: [],
      retiredBoards: [],
      teamAccess: {},
    });
    flush();
    expect(h.container.textContent).toContain('U2');
    // The op path's mirror: ONE store write moves the row — the slice
    // prop still holds the old role, and is never read.
    h.store.writeMembers('ws1', [{ user_id: 'u1', role: 'member' }]);
    flush();
    expect(h.container.textContent).toContain('U1');
    h.unmount();
  });
});
