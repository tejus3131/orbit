// The board page's roster mirror (#136): a relayed workspace roster op
// decodes into the entity store through the same write paths the
// members page uses — the drawer's markdown contexts read the store, so
// the mirror is what keeps a teammate's roster change one frame from
// every open drawer (docs/architecture/ui-data.md rule 1). Access ops
// are deliberately NOT mirrored (no single-row revoke path in the
// store; the detail still owns those reads).
import { describe, expect, it } from 'vitest';
import { flush } from 'solid-js';

import { createEntityStore } from '../../../lib/entity-store';
import { mirrorRosterToStore } from './create-workspace-sync';

describe('mirrorRosterToStore (#136)', () => {
  it('a relayed member-role op patches the store row — the drawer sees the role in one frame', () => {
    const store = createEntityStore();
    store.writeMembers('ws1', [
      {
        user_id: 'u2',
        role: 'member',
        display_name: 'Robin',
        username: null,
        email: 'robin@example.test',
        avatar_url: null,
        created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    mirrorRosterToStore(store, 'ws1', { kind: 'member-role', userId: 'u2', role: 'admin' });
    flush();
    expect(store.memberById('u2')?.role).toBe('admin');
  });

  it('a relayed team lifecycle lands whole: create, membership, delete', () => {
    const store = createEntityStore();
    mirrorRosterToStore(store, 'ws1', {
      kind: 'team-created',
      teamId: 'tm1',
      name: 'Design',
      description: '',
    });
    mirrorRosterToStore(store, 'ws1', {
      kind: 'team-member',
      teamId: 'tm1',
      userId: 'u3',
      role: 'admin',
    });
    flush();
    expect(store.teamById('tm1')?.name).toBe('Design');
    expect(store.teamMembersOf('tm1')).toEqual([{ team_id: 'tm1', user_id: 'u3', role: 'admin' }]);
    // The removal takes the links with it (the store's own contract).
    mirrorRosterToStore(store, 'ws1', { kind: 'team-deleted', teamId: 'tm1' });
    flush();
    expect(store.teamById('tm1')).toBeUndefined();
    expect(store.teamMembersOf('tm1')).toEqual([]);
  });

  it('a relayed member rename patches the name and nothing else (#134)', () => {
    const store = createEntityStore();
    store.writeMembers('ws1', [
      {
        user_id: 'u5',
        role: 'admin',
        display_name: 'Vic Viewer',
        username: null,
        email: 'vic@example.test',
        avatar_url: null,
        created_at: '2026-01-01T00:00:00Z',
      },
    ]);
    mirrorRosterToStore(store, 'ws1', {
      kind: 'member-renamed',
      userId: 'u5',
      displayName: 'Vic Renamed',
    });
    flush();
    const member = store.memberById('u5');
    expect(member?.display_name).toBe('Vic Renamed');
    expect(member?.role).toBe('admin');
    expect(member?.email).toBe('vic@example.test');
  });

  it('a relayed removal drops the member and every access override they held', () => {
    const store = createEntityStore();
    store.writeMembers('ws1', [
      {
        user_id: 'u4',
        role: 'member',
        display_name: 'Lee',
        username: null,
        email: null,
        avatar_url: null,
        created_at: '',
      },
    ]);
    store.writeBoardAccess('ws1', [{ board_id: 'b1', user_id: 'u4', access: 'edit' }]);
    mirrorRosterToStore(store, 'ws1', { kind: 'member-removed', userId: 'u4' });
    flush();
    expect(store.memberById('u4')).toBeUndefined();
    expect(store.accessOverrideFor('b1', 'u4')).toBeUndefined();
  });

  it('access ops are not mirrored — the detail still owns those reads', () => {
    const store = createEntityStore();
    mirrorRosterToStore(store, 'ws1', {
      kind: 'access-changed',
      boardId: 'b1',
      userId: 'u5',
      access: 'view',
    });
    flush();
    expect(store.accessOverrideFor('b1', 'u5')).toBeUndefined();
  });
});
