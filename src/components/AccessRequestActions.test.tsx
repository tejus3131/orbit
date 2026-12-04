// InviteActions' live done-state (card #140, acceptance 1): the invite
// row in workspace_invites is the durable record of "already
// accepted", so the badge follows row.invite_status — an accept from
// the email link or another device lands as a NEW row object from the
// live inbox and flips the open panel, no local answer, no refresh.
// The done prop still owns this device's own answers while the invite
// is pending; the server's accepted beats any local state.
import { describe, expect, it, vi } from 'vitest';
import { createSignal } from 'solid-js';
import { flush } from 'solid-js';
import { render } from '@solidjs/testing-library';

import { InviteActions } from './AccessRequestActions';
import type { NotificationRow } from '../lib/notifications';

// acceptInvite is a server function and is not under test here — the
// derivation is. Mocked so the test never loads the server machinery.
vi.mock('../lib/workspaces', () => ({ acceptInvite: vi.fn() }));

const inviteRow = (over: Partial<NotificationRow> = {}): NotificationRow => ({
  id: 'n1',
  kind: 'invite',
  card_id: null,
  board_id: null,
  actor_id: null,
  subject_id: null,
  body: null,
  created_at: '2026-12-05T00:00:00.000Z',
  seen_at: null,
  actor_name: null,
  subject_name: null,
  subject_team_id: null,
  subject_team_name: null,
  href: '/invite/0d7c4f2a1b3e5d7f',
  card_number: null,
  card_title: null,
  board_name: null,
  invite_status: 'pending',
  ...over,
});

describe('InviteActions', () => {
  it('shows the buttons while the invite is pending and unanswered', () => {
    const utils = render(() => <InviteActions row={inviteRow()} done={null} onDone={() => {}} />);
    expect(utils.getByText('Accept')).toBeInTheDocument();
    expect(utils.getByText('Deny')).toBeInTheDocument();
  });

  it('flips to Accepted when the live row says the invite was accepted elsewhere', () => {
    // The re-snapshot delivers a NEW row object for the same
    // notification — the open panel must follow it without a remount
    // or refresh.
    const [row, setRow] = createSignal(inviteRow());
    const utils = render(() => <InviteActions row={row()} done={null} onDone={() => {}} />);
    expect(utils.getByText('Accept')).toBeInTheDocument();

    setRow(inviteRow({ invite_status: 'accepted' }));
    flush();
    expect(utils.getByText('Accepted ✓')).toBeInTheDocument();
    expect(utils.queryByText('Accept')).not.toBeInTheDocument();
    expect(utils.queryByText('Deny')).not.toBeInTheDocument();
  });

  it('lets the server’s accepted override this device’s decline', () => {
    // Declined here, accepted from the email link afterwards: the
    // workspace_invites row is the truth, the decline was only this
    // notification's local state.
    const [row, setRow] = createSignal(inviteRow());
    const utils = render(() => <InviteActions row={row()} done="declined" onDone={() => {}} />);
    expect(utils.getByText('Declined')).toBeInTheDocument();

    setRow(inviteRow({ invite_status: 'accepted' }));
    flush();
    expect(utils.getByText('Accepted ✓')).toBeInTheDocument();
  });

  it('still honors this device’s decline while the invite stays pending', () => {
    const utils = render(() => (
      <InviteActions row={inviteRow()} done="declined" onDone={() => {}} />
    ));
    expect(utils.getByText('Declined')).toBeInTheDocument();
    expect(utils.queryByText('Accept')).not.toBeInTheDocument();
  });
});
