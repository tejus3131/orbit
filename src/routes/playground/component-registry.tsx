// The playground's component catalogue: every page renders the SAME
// production implementations the app imports (never a parallel copy),
// side by side with their states. Fixtures are synthetic; interactions
// are display-only.
import { For, onSettled } from 'solid-js';
import type { JSX } from '@solidjs/web';

import { Button, type ButtonVariant } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Input';
import { Badge } from '../../components/ui/Badge';
import { Surface } from '../../components/ui/Surface';
import { TagChip } from '../../components/TagChip';
import { StatusPage } from '../../components/StatusPage';
import { PendingBadge } from '../../components/PendingBadge';
import { SyncStatusChip } from '../../components/SyncStatusChip';
import { markBoardSynced } from '../../lib/offline-state';
import { STATUS_VARIANTS } from '../../lib/errors/status-variant';
import { FixtureContext } from './fixtures';
import { LifecycleTag } from './shell';

/** A labelled row of examples — the catalogue's one layout idea:
 * comparable variants side by side under the same fixture + viewport. */
function Row(props: { label: string; children: JSX.Element }) {
  return (
    <section class="mb-8">
      <h3 class="mb-2 text-orb-xs font-semibold uppercase tracking-wider text-orb-text-3">
        {props.label}
      </h3>
      <div class="flex flex-wrap items-center gap-3 rounded-orb-md bg-orb-bg p-4">
        {props.children}
      </div>
    </section>
  );
}

/** Light and dark side by side — the tokens override on the .dark
 *  subtree, so both themes render in one viewport without touching the
 *  user's own theme choice. The child is a RENDER FUNCTION: Solid
 *  creates JSX children once, and mounting those same nodes twice would
 *  move them into the second panel (the light panel would render
 *  empty) — calling the function per panel builds each side its own
 *  nodes. */
function ThemePair(props: { children: () => JSX.Element }) {
  return (
    <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div class="rounded-orb-md bg-orb-bg p-4">{props.children()}</div>
      <div class="dark rounded-orb-md bg-orb-bg p-4">{props.children()}</div>
    </div>
  );
}

const BUTTON_VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'danger'];

/** The catalogue's index list — the gallery index and the components
 *  index render the SAME list (one source; they used to be two copies
 *  that could drift). */
export function ComponentList() {
  return (
    <ul class="grid grid-cols-1 gap-orb-2 sm:grid-cols-2">
      <For each={Object.entries(PAGES) as [string, PlaygroundPage][]}>
        {([name, page]: [string, PlaygroundPage]) => (
          <li>
            <a
              href={`/playground/components/${name}`}
              class="flex items-center justify-between rounded-orb-md border border-orb-line px-orb-3 py-orb-2 text-orb-sm hover:bg-orb-bg-1"
            >
              <span class="font-medium">{page.title}</span>
              <LifecycleTag status={page.status} />
            </a>
          </li>
        )}
      </For>
    </ul>
  );
}

export type PlaygroundPage = {
  title: string;
  status: 'exploration' | 'candidate' | 'shipping' | 'retired';
  render: () => JSX.Element;
};

export const PAGES: Record<string, PlaygroundPage> = {
  button: {
    title: 'Button',
    status: 'shipping',
    render: () => (
      <>
        <Row label="Variants — the 60/30/10 discipline (accent on primary only)">
          <For each={BUTTON_VARIANTS}>
            {(variant) => <Button variant={variant}>{variant}</Button>}
          </For>
        </Row>
        <Row label="Sizes">
          <Button size="sm">Small</Button>
          <Button size="md">Medium</Button>
        </Row>
        <Row label="States — hover, focus-visible (keyboard), disabled">
          <Button>Hover me</Button>
          <span class="text-orb-xs text-orb-text-3">← tab into the next one</span>
          <Button onClick={() => {}}>Focus target</Button>
          <Button disabled>Disabled</Button>
        </Row>
        <Row label="Themes — light and dark read the same tokens">
          <ThemePair>
            {() => (
              <>
                <Button>Primary</Button>
                <Button variant="secondary">Secondary</Button>
              </>
            )}
          </ThemePair>
        </Row>
      </>
    ),
  },
  input: {
    title: 'Input + Field',
    status: 'shipping',
    render: () => (
      <>
        <Row label="States — empty, filled, focus, invalid (error), disabled">
          <div class="grid w-full max-w-sm grid-cols-1 gap-3">
            <Field label="Empty">
              <Input placeholder="Type something…" />
            </Field>
            <Field label="Filled">
              <Input value="Renaming surfaces" onInput={() => {}} />
            </Field>
            <Field label="Error" hint="Names must be unique in the workspace.">
              <Input value="design" invalid />
            </Field>
            <Field label="Disabled">
              <Input value="not now" disabled />
            </Field>
          </div>
        </Row>
        <Row label="Loading — the cold-path skeleton (never on a warm open)">
          <div class="h-[38px] w-full max-w-sm animate-pulse rounded-orb-sm bg-orb-bg-2" />
        </Row>
      </>
    ),
  },
  badge: {
    title: 'Badge (tag hues)',
    status: 'shipping',
    render: () => (
      <Row label="The 8 perceptually even hues — light and dark hold contrast">
        <ThemePair>
          {() => (
            <div class="flex flex-wrap gap-2">
              <For each={[1, 2, 3, 4, 5, 6, 7, 8] as const}>
                {(hue) => <Badge hue={hue}>hue {hue}</Badge>}
              </For>
            </div>
          )}
        </ThemePair>
      </Row>
    ),
  },
  surface: {
    title: 'Surface (the P2 elevation axis)',
    status: 'candidate',
    render: () => (
      <>
        <Row label="Tones — raised (level 1), well, page">
          <Surface>A raised card — shadow-orb-1</Surface>
          <Surface tone="well">A well — bg-orb-bg-2</Surface>
          <Surface tone="page">A page — bg-orb-bg</Surface>
        </Row>
        <Row label="Flat vs elevated — the P2 experiment, side by side">
          <ThemePair>
            {() => (
              <div class="flex gap-3">
                <Surface flat>
                  <div class="p-4 text-orb-sm">Flat</div>
                </Surface>
                <Surface>
                  <div class="p-4 text-orb-sm">Elevated</div>
                </Surface>
              </div>
            )}
          </ThemePair>
        </Row>
      </>
    ),
  },
  'tag-chip': {
    title: 'TagChip (the L5 worked example)',
    status: 'shipping',
    render: () => (
      <FixtureContext>
        <Row label="The REAL component — names resolve from the entity store via selectors">
          <TagChip tagId="orb-fixture-tag-1" fallbackName="design" />
          <TagChip tagId="orb-fixture-tag-2" fallbackName="backend" />
          <TagChip tagId="orb-fixture-tag-3" fallbackName="needs-review" />
          <TagChip tagId="orb-fixture-tag-unknown" fallbackName="cold-paint fallback" />
          <TagChip tagId="orb-fixture-tag-1" variant="drawer" />
        </Row>
      </FixtureContext>
    ),
  },
  'status-pages': {
    title: 'StatusPage (the failure faces)',
    status: 'shipping',
    render: () => (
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
    ),
  },
  'sync-chip': {
    title: 'SyncStatusChip + PendingBadge (the pending-changes UI)',
    status: 'shipping',
    render: () => (
      <>
        <Row label="Every chip state — Synced / Syncing N… / Offline · N pending / N failed (opens the failures tray)">
          <SyncStatusChip
            pending={() => 0}
            failed={() => 0}
            connectivity={() => 'online'}
            onOpenFailures={() => {}}
          />
          <SyncStatusChip
            pending={() => 2}
            failed={() => 0}
            connectivity={() => 'online'}
            onOpenFailures={() => {}}
          />
          <SyncStatusChip
            pending={() => 3}
            failed={() => 0}
            connectivity={() => 'offline'}
            onOpenFailures={() => {}}
          />
          <SyncStatusChip
            pending={() => 0}
            failed={() => 2}
            connectivity={() => 'online'}
            onOpenFailures={() => {}}
          />
          <span class="text-orb-xs text-orb-text-3">
            display-only: on a board, the failed chip opens the real tray
          </span>
        </Row>
        <Row label="Synced with a watermark — the board header's real face (the stamp arrives on settle)">
          <WatermarkedChip />
        </Row>
        <Row label="Themes — light and dark hold the same chips">
          <ThemePair>
            {() => (
              <div class="flex flex-wrap items-center gap-2">
                <SyncStatusChip
                  pending={() => 0}
                  failed={() => 0}
                  connectivity={() => 'online'}
                  onOpenFailures={() => {}}
                />
                <SyncStatusChip
                  pending={() => 1}
                  failed={() => 0}
                  connectivity={() => 'online'}
                  onOpenFailures={() => {}}
                />
                <SyncStatusChip
                  pending={() => 5}
                  failed={() => 0}
                  connectivity={() => 'offline'}
                  onOpenFailures={() => {}}
                />
                <SyncStatusChip
                  pending={() => 0}
                  failed={() => 1}
                  connectivity={() => 'online'}
                  onOpenFailures={() => {}}
                />
              </div>
            )}
          </ThemePair>
        </Row>
        <Row label="PendingBadge — the per-item marker (card face, chat message, comment)">
          <div class="flex flex-col gap-2">
            <div class="relative w-full max-w-sm rounded-orb-md border border-orb-line bg-orb-bg-1 p-3 text-orb-sm">
              A card whose move op is in flight
              <PendingBadge when class="absolute -top-2 right-2" />
            </div>
            <div class="flex items-center gap-2 text-orb-sm">
              <span class="text-orb-text-3">You · 14:32</span>
              <PendingBadge when />
            </div>
            <div class="flex items-center gap-2 text-orb-sm">
              <span class="text-orb-text-3">A synced row for contrast</span>
            </div>
          </div>
        </Row>
      </>
    ),
  },
};

/** The synced state with a real watermark behind it: seeds the module's
 * watermark map under a synthetic board id (the live route does this
 * on every durable merge) so the "Synced HH:MM" face renders, not just
 * the watermark-less "Synced". */
function WatermarkedChip() {
  onSettled(() => {
    markBoardSynced('orb-fixture-board-synced', 1);
  });
  return (
    <SyncStatusChip
      pending={() => 0}
      failed={() => 0}
      boardId="orb-fixture-board-synced"
      onOpenFailures={() => {}}
    />
  );
}
