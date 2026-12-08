// A page whose address names a thing without its workspace: look it up, make
// that workspace the current one (the left pane follows what is shown), then
// render. Not found says so; a lookup that fails offers Retry.
import { revalidate } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import { Show, createEffect } from 'solid-js';

import { teamPlace, type Place } from '../../lib/nav/resolve';
import { switchWorkspaceOrdered } from '../../lib/workspaces';
import { BlockFailure, createBlockRead } from '../home/Block';
import { StatusPage } from '../StatusPage';
import { Page } from './Page';

export function ByTeamAddress(props: {
  id: string;
  missing: string;
  children: (place: () => Place) => JSX.Element;
}) {
  const found = createBlockRead(
    () => props.id,
    (id) => teamPlace(id),
  );
  createEffect(
    () => found.data()?.workspaceId ?? null,
    (workspaceId) => {
      if (!workspaceId) return;
      void switchWorkspaceOrdered(workspaceId)
        .then((outcome) => {
          if (outcome === 'switched') {
            revalidate('workspaces');
            revalidate('boards');
          }
        })
        .catch(() => {
          // Offline: the page still renders from what is saved.
        });
    },
  );
  return (
    <Show
      when={found.data()}
      keyed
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
      {(place) => props.children(() => place)}
    </Show>
  );
}
