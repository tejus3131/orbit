// Under a question that must be answered: whose account this is, and how to leave
// without answering.
import { useAction } from '@solidjs/router';

import type { signOut } from '../lib/auth';
import { cachePurge } from '../lib/cache';
import { askFirst } from '../lib/confirm';
import { accountPath } from '../lib/nav/addresses';
import { signOutQuestion } from '../lib/questions';

const LINK = 'text-orb-text-3 underline underline-offset-2 hover:text-orb-text';

export function WayOut(props: { email: string; signOut: typeof signOut }) {
  const endSession = useAction(props.signOut);
  return (
    <p class="mt-orb-4 text-center text-orb-sm text-orb-text-3">
      Signed in as {props.email}.{' '}
      <button
        type="button"
        class={LINK}
        onClick={() =>
          askFirst(
            signOutQuestion(async () => {
              cachePurge();
              await endSession(new FormData());
            }),
          )
        }
      >
        Sign out
      </button>
      <span aria-hidden="true"> · </span>
      <a href={accountPath('data')} class={LINK}>
        Export or delete your data
      </a>
    </p>
  );
}
