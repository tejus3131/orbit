// A page whose address names a thing without its workspace (an entry address:
// `/b/:id`, `/t/:id`, `/p/:id`): look it up, then render. Not found says so;
// a lookup that fails offers Retry. The canonical page under `/w/:ws` is what
// stays on screen: `ToCanonical` replaces the entry address with it.
import { useLocation, useNavigate } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { Show, createEffect } from 'solid-js';

import { teamPlace, type Place } from '../../lib/nav/resolve';
import { BlockFailure, createBlockRead } from '../home/Block';
import { StatusPage } from '../StatusPage';
import { Page } from './Page';

export function ByAddress(props: {
  id: string;
  missing: string;
  lookup: (id: string) => Promise<Place | null>;
  /** What to show instead of "not found" or Retry, when it returns something. */
  unavailable?: () => JSX.Element | null;
  children: (place: () => Place) => JSX.Element;
}) {
  const found = createBlockRead(
    () => props.id,
    (id) => props.lookup(id),
  );
  // Not found, or not reachable: the caller may say it better (offline, a
  // board that was never saved).
  const unavailable = () =>
    found.failed() || found.settled() ? (props.unavailable?.() ?? null) : null;
  return (
    <Show
      when={found.data()}
      keyed
      fallback={
        <Show
          when={unavailable()}
          fallback={
            <Show
              when={found.failed()}
              fallback={
                // `data` is null both while loading and for "no such thing".
                <Show
                  when={found.settled()}
                  fallback={
                    <Page>
                      <p role="status" class="text-sm text-neutral-500">
                        Loading…
                      </p>
                    </Page>
                  }
                >
                  <StatusPage variant="404" message={props.missing} />
                </Show>
              }
            >
              <Page>
                <BlockFailure when what="this page" onRetry={found.retry} />
              </Page>
            </Show>
          }
        >
          {(custom) => custom()}
        </Show>
      }
    >
      {(place) => props.children(() => place)}
    </Show>
  );
}

export const ByTeamAddress = (props: Omit<Parameters<typeof ByAddress>[0], 'lookup'>) => (
  <ByAddress {...props} lookup={teamPlace} />
);

/** Replace an entry address with its canonical one, keeping the query (the
 *  open card, chat or settings) and the hash. */
export function ToCanonical(props: { to: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  createEffect(
    () => props.to,
    (to) => {
      navigate(to + location.search + location.hash, { replace: true });
    },
  );
  return null;
}
