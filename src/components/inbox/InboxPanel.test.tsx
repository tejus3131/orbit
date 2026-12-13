// The panel keeps your place: on Unread an opened item stays listed, and a
// control that leaves hands focus to the item now in its place.
import { describe, expect, it, vi } from 'vitest';
import { createSignal, flush } from 'solid-js';
import { render } from '@solidjs/testing-library';

import InboxPanel, { type InboxView } from './InboxPanel';
import type { InboxActions } from './InboxItem';
import type { NotificationRow } from '../../lib/notifications';

vi.mock('../../lib/workspaces', () => ({ acceptInvite: vi.fn() }));

const row = (id: string, seen: string | null = null): NotificationRow =>
  ({
    id,
    kind: 'team_added',
    card_id: null,
    board_id: null,
    actor_name: id,
    subject_team_name: id,
    created_at: '2026-12-13T00:00:00.000Z',
    seen_at: seen,
    body: null,
    card_number: null,
  }) as NotificationRow;

const actions = {
  meId: () => null,
  offline: () => false,
  inviteAnswer: () => null,
} as unknown as InboxActions;

function open(rows: () => NotificationRow[], kept: string[] = []) {
  const view: InboxView = { all: false, filter: 'all', open: null, kept, chat: false };
  return render(() => (
    <InboxPanel
      rows={rows()}
      ready
      failed={false}
      onRetry={() => {}}
      view={view}
      onView={() => {}}
      actions={actions}
      onReadAll={() => {}}
      onClose={() => {}}
      more={{ can: false, loading: false, load: () => {} }}
    />
  ));
}

describe('InboxPanel', () => {
  it('lists an item opened this visit under Unread though it is read', () => {
    const utils = open(() => [row('one', '2026-12-13T00:00:00.000Z'), row('two')], ['one']);
    expect(utils.container.querySelectorAll('[data-inbox-row]')).toHaveLength(2);
  });

  it('moves focus to the next item when the focused control leaves', async () => {
    const [rows, setRows] = createSignal([row('one'), row('two')]);
    const utils = open(rows);
    flush();
    utils.getAllByLabelText('Mark as read')[0]!.focus();
    setRows([row('two')]);
    flush();
    await vi.waitFor(() => expect(document.activeElement?.textContent).toContain('two'));
  });
});
