// Extracted from the playground component registry (card #137): the
// StatusPage gallery page. The registry stays a wiring file (L5 rule
// 6); the JSX is the registry's, verbatim.
import { For } from 'solid-js';

import { StatusPage } from '../StatusPage';
import { STATUS_VARIANTS } from '../../lib/errors/status-variant';
import { Row } from './GalleryParts';

export function StatusPagesGallery() {
  return (
    <>
      <Row label="All eight variants — one shape: title, one sentence, ONE primary action, a secondary link">
        <For each={STATUS_VARIANTS}>
          {(variant) => (
            <div class="w-full max-w-md rounded-orb-md border border-orb-line">
              <StatusPage variant={variant} />
            </div>
          )}
        </For>
      </Row>
      <Row label="Overrides — wiring sites specialise copy and actions">
        <div class="grid w-full grid-cols-1 gap-3 md:grid-cols-2">
          <div class="rounded-orb-md border border-orb-line">
            <StatusPage
              variant="410"
              title="That card is resolved"
              message="The card this page pointed at has been resolved and taken off its board."
            />
          </div>
          <div class="rounded-orb-md border border-orb-line">
            <StatusPage
              variant="403"
              onRequestAccess={() => {}}
              message="Display-only here: the live action self-requests on the denied board page (0109) — but the states are real: click me."
            />
          </div>
          <div class="rounded-orb-md border border-orb-line">
            <StatusPage
              variant="401"
              primary={{ label: 'Sign in', href: '/sign-in?next=%2Fplayground' }}
              message="The wired 401 carries `next` (lib/next-path.ts) so sign-in returns to the page that asked."
            />
          </div>
          <div class="rounded-orb-md border border-orb-line">
            <StatusPage
              variant="500"
              errorId="orb-fixture-error-id"
              message="The error ID slot renders a support handle when the caller has one."
            />
          </div>
        </div>
      </Row>
      <Row label="429 — the retry countdown (display-only; watch it tick)">
        <div class="w-full max-w-md rounded-orb-md border border-orb-line">
          <StatusPage variant="429" retryAfterSeconds={30} />
        </div>
      </Row>
    </>
  );
}
