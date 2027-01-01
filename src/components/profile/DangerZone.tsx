// Deleting the account. Owns the op (the purge before landing included); the
// account read stays the `me` selector. Offline it says why, disabled (#255).
import { revalidate, useNavigate } from '@solidjs/router';
import { createMemo } from 'solid-js';

import { deleteAccount, getMe } from '../../lib/auth';
import { askFirst } from '../../lib/confirm';
import { outboxPurgeUser } from '../../lib/outbox-store';
import { armSignOut } from '../../lib/session-events';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { Section } from './Section';

export function DangerZone() {
  const me = createMemo(() => getMe());
  const navigate = useNavigate();
  const offline = useOffline();
  const deleteAccountNow = async () => {
    const userId = me()?.id;
    await deleteAccount();
    if (userId) {
      outboxPurgeUser(userId);
      // #114: only after it worked. Armed by a refused delete, a later end of
      // this session would tell the other tabs the wrong thing.
      armSignOut(userId);
    }
    // The server ended every session; make sure no cached view of the
    // account lingers, then land signed-out with the date to act by.
    revalidate('me');
    navigate('/auth?deletion=scheduled');
  };

  return (
    <Section
      title="Delete your account"
      hint={
        <>
          Your account is deleted 30 days after you ask, and signing in during that time cancels it.
          You are signed out everywhere now. Workspaces where you are the only member are removed.
          What you added to shared workspaces stays there under your name and photo. Workspaces you
          own with other people must be transferred first.
        </>
      }
    >
      <div class="flex items-center gap-orb-2">
        <Button
          variant="secondary"
          disabled={offline()}
          onClick={() =>
            askFirst({
              title: 'Delete your account?',
              body: 'You are signed out everywhere now, and the account is deleted in 30 days.',
              note: 'Signing in during that time cancels it.',
              typed: 'delete',
              action: 'Delete account',
              run: deleteAccountNow,
            })
          }
        >
          Delete account…
        </Button>
        <OfflineNote />
      </div>
    </Section>
  );
}
