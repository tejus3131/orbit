// BoardSettings' mention-access (delegation) switch is owners/admins only
// (#115): members get a read-only status line instead of the toggle, admins
// keep the switch exactly as it was. The server function (updateBoard) and
// MCP update_board enforce the same rule — this pins the UI half.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { closeQuestion, question } from '../../lib/confirm';
import { BoardSettings } from './BoardSettings';
import type { Member, WorkspaceDetail } from '../../lib/workspaces';
import type { CardView, ListRow } from '../../lib/boards';

// ── fixtures ──────────────────────────────────────────────────────────────

const BOARD_ID = '5eed0000-0000-4000-8003-000000000115';
const MEMBER_ID = '4cc1d2e3-7b55-4a4f-8d42-c15b3e6f8a12';

const member = (): Member => ({
  user_id: MEMBER_ID,
  person_id: MEMBER_ID,
  role: 'member',
  display_name: 'Morgan Member',
  email: 'morgan@orbit.test',
  avatar_url: null,
  created_at: '2026-01-01T00:00:00Z',
});

const detail = (): WorkspaceDetail => ({
  workspace: { id: 'ws1', name: 'Acme', invite_domains: [], board_creation: 'admins' },
  myRole: 'member',
  members: [member()],
  invites: [],
  boards: [{ id: BOARD_ID, name: 'Roadmap' }],
  retiredBoards: [],
  access: {},
  tags: [],
  teams: [],
  deactivatedTeams: [],
  teamAccess: {},
});

const harness = (over: {
  isWsAdmin: boolean;
  accessDelegation: boolean;
  access?: 'edit' | 'view' | null;
}) => {
  const onToggleDelegation = vi.fn();
  const onChangeAccess = vi.fn();
  const utils = render(() => (
    <BoardSettings
      boardId={BOARD_ID}
      board={{ name: 'Roadmap', description: '' }}
      canEdit={over.isWsAdmin}
      isWsAdmin={over.isWsAdmin}
      canRetire={over.isWsAdmin}
      accessDelegation={over.accessDelegation}
      onToggleDelegation={onToggleDelegation}
      detail={detail()}
      meId={MEMBER_ID}
      error={null}
      onError={vi.fn()}
      onTeamAccessChanged={vi.fn()}
      onRename={vi.fn()}
      onDescribe={vi.fn()}
      onEffectiveAccess={() => over.access ?? null}
      onIsGrantable={() => over.access !== undefined}
      onChangeAccess={onChangeAccess}
      onRetire={vi.fn()}
      onClose={vi.fn()}
      cardCount={0}
      resolvedCards={[] as CardView[]}
      lists={[] as ListRow[]}
      onUnresolve={vi.fn()}
    />
  ));
  return { utils, onToggleDelegation, onChangeAccess };
};

// ── member view: the switch is gone, a status line remains (#115) ─────────

describe('BoardSettings mention access — plain member', () => {
  it('shows a read-only status line instead of the switch (delegation on)', () => {
    const { utils, onToggleDelegation } = harness({ isWsAdmin: false, accessDelegation: true });
    flush();

    expect(utils.queryByRole('switch')).not.toBeInTheDocument();
    expect(utils.container.textContent).toContain(
      'Members can grant access: on — set by workspace owners and admins.',
    );
    // The switch's label would contradict the status line when off.
    expect(utils.container.textContent).not.toContain('Anyone with access can grant board access');
    // Nothing in the drawer offers the mutation.
    expect(onToggleDelegation).not.toHaveBeenCalled();
  });

  it('reads "off" when delegation is off', () => {
    const { utils } = harness({ isWsAdmin: false, accessDelegation: false });
    flush();

    expect(utils.queryByRole('switch')).not.toBeInTheDocument();
    expect(utils.container.textContent).toContain(
      'Members can grant access: off — set by workspace owners and admins.',
    );
    expect(utils.container.textContent).not.toContain('Anyone with access can grant board access');
  });
});

// ── admin view: unchanged — the switch stays and works ────────────────────

describe('BoardSettings mention access — workspace admin', () => {
  it('keeps the switch and the explanation, reflecting the current state', () => {
    const { utils } = harness({ isWsAdmin: true, accessDelegation: true });
    flush();

    const toggle = utils.getByRole('switch');
    expect(toggle).toBeChecked();
    expect(utils.container.textContent).toContain('Anyone with access can grant board access');
    expect(utils.container.textContent).toContain('the author can let them in directly');
  });

  it('clicking the switch requests the flipped value', () => {
    const on = harness({ isWsAdmin: true, accessDelegation: true });
    on.utils.getByRole('switch').click();
    flush();
    expect(on.onToggleDelegation).toHaveBeenCalledTimes(1);
    expect(on.onToggleDelegation).toHaveBeenCalledWith(false);

    const off = harness({ isWsAdmin: true, accessDelegation: false });
    off.utils.getByRole('switch').click();
    flush();
    expect(off.onToggleDelegation).toHaveBeenCalledWith(true);
  });
});

// ── taking access away asks first (ADR-0047) ──────────────────────────────

const take = (utils: ReturnType<typeof harness>['utils']) =>
  fireEvent.change(utils.getByLabelText('Access for Morgan Member'), { target: { value: '' } });

describe('BoardSettings access — None', () => {
  it('asks before it takes access away', () => {
    const { utils, onChangeAccess } = harness({
      isWsAdmin: true,
      accessDelegation: true,
      access: 'edit',
    });
    take(utils);
    flush();
    expect(onChangeAccess).not.toHaveBeenCalled();
    expect(question()?.action).toBe('Remove access');
    // Not taken yet, so the list still says what they have.
    expect(utils.getByLabelText('Access for Morgan Member')).toHaveValue('edit');
    void question()?.run();
    expect(onChangeAccess).toHaveBeenCalledWith(MEMBER_ID, null);
    closeQuestion();
    flush();
  });

  it('does nothing when None is already shown: the list may be an old saved copy', () => {
    const { utils, onChangeAccess } = harness({
      isWsAdmin: true,
      accessDelegation: true,
      access: null,
    });
    take(utils);
    flush();
    expect(onChangeAccess).not.toHaveBeenCalled();
    expect(question()).toBeNull();
  });
});
