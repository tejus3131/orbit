// A page that needs you signed in. The server already sends signed-out
// visitors to sign-in; this is for a session that has since died, and for the
// offline shell, where "nobody" may only mean "no network".
import { useLocation } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { Loading, Show } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { signInHref } from '../../lib/next-path';
import { OfflineFallback } from '../OfflineFallback';
import { StatusPage } from '../StatusPage';
import { PageLoading } from '../ui/Feedback';

export function SignedInOnly(props: { me: () => MeProfile | null; children: JSX.Element }) {
  const location = useLocation();
  return (
    <Loading fallback={<PageLoading />}>
      <Show
        when={props.me()}
        fallback={
          <OfflineFallback>
            <StatusPage
              variant="401"
              primary={{
                label: 'Sign in again',
                href: signInHref(location.pathname + location.search),
              }}
            />
          </OfflineFallback>
        }
      >
        {props.children}
      </Show>
    </Loading>
  );
}
