// The card's Activity tab: every change to the card, by whom. Render-only:
// the engine stays with the drawer.
import { For, Show, createMemo } from 'solid-js';

import { useOffline } from '../../../lib/use-offline';
import { createWindowList } from '../../../lib/create-window-list';
import type { CardEventRow } from '../../../lib/boards';
import { TimelineRow } from './timeline-text';
import { trailLines } from './trail';

/** A row's height in px until the first rows are measured. */
const ROW = 32;

export function ActivityPanel(props: {
  events: CardEventRow[];
  timelineRows: CardEventRow[];
  /** #225 — the drawer page holds the newest 100 trail rows; older
   *  pages load on demand (the comments' "Load earlier" shape). */
  loadingEarlier: boolean;
  noMoreEarlier: boolean;
  loadEarlier: () => Promise<void>;
  /** #260 — offline and this card's activity page was never delivered
   *  (live or saved): the placeholder says "needs a connection" instead
   *  of pretending the card has no history. */
  activityNeedsConnection: boolean;
  meId: string | null;
  onBodyClick: (event: MouseEvent) => void;
  onBodyHover: (event: MouseEvent) => void;
}) {
  // Older trail pages are server reads — hidden offline, like the
  // chat's "Load earlier" (nothing that can't be done stays silent).
  const offline = useOffline();

  // Windowed timeline (card #139, perf rule 10): a card with a long
  // activity trail (older pages loaded) paints a window around the
  // scroll position. This panel div IS the scroller — the window math
  // subtracts the list's own offset (title, description above), so the
  // window opens on the rows the reader is actually looking at.
  const lines = createMemo(() => trailLines(props.timelineRows));
  let scrollerEl: HTMLDivElement | null = null;
  let trailEl: HTMLOListElement | null = null;
  const trail = createWindowList({
    rows: lines,
    viewport: () => scrollerEl,
    list: () => trailEl,
    estimate: ROW,
    gap: 0,
    rowSelector: '[data-timeline-row]',
  });
  return (
    <div
      ref={(el) => (scrollerEl = el)}
      onScroll={trail.onScroll}
      data-scroll-area="card-activity"
      class="min-h-0 flex-1 overflow-y-auto px-5 py-3"
    >
      {/* ── activity timeline: every change, by whom ───────────────── */}
      <div class="flex flex-col gap-1.5">
        <Show
          when={props.events.length > 0}
          fallback={
            <Show
              when={props.activityNeedsConnection}
              fallback={
                <p class="text-xs text-orb-text-3">
                  Everything that happens to this card — moves, renames, tags, assignments — lands
                  here.
                </p>
              }
            >
              {/* #260: never loaded on this device + offline ≠ "nothing
                  has happened" — the history may exist; the device just
                  can't reach it. */}
              <p class="text-xs text-orb-text-3">
                Activity needs a connection — it isn’t saved on this device yet.
              </p>
            </Show>
          }
        >
          <ol
            ref={(el) => {
              trailEl = el;
            }}
            class="orb-timeline flex flex-col [&>li:first-child>h3]:pt-0"
            onClick={props.onBodyClick}
            onMouseOver={props.onBodyHover}
          >
            {/* Windowed rendering (card #139): long trails render a
                window around the scroll position; the spacers stand in
                for the off-window rows so the scroll geometry stays
                honest. */}
            <Show when={trail.rendered().start > 0}>
              <li
                aria-hidden="true"
                class="shrink-0"
                style={{ height: `${trail.rendered().start * ROW}px` }}
              />
            </Show>
            <For each={trail.rendered().slice} keyed={(line) => line.row.id}>
              {(line) => <TimelineRow line={line()} meId={props.meId} />}
            </For>
            <Show when={trail.rendered().end < lines().length}>
              <li
                aria-hidden="true"
                class="shrink-0"
                style={{ height: `${(lines().length - trail.rendered().end) * ROW}px` }}
              />
            </Show>
          </ol>
          {/* #225 — older pages go below; the button hides once the trail
              ran out. */}
          <div class="flex items-center gap-2 pt-orb-2">
            <Show when={!props.loadingEarlier && !props.noMoreEarlier && !offline()}>
              <button
                type="button"
                class="text-orb-xs font-medium text-orb-accent-text hover:underline"
                onClick={() => void props.loadEarlier()}
              >
                Load earlier
              </button>
            </Show>
            <Show when={props.loadingEarlier}>
              <span class="orb-wait text-orb-xs text-orb-text-3">Loading…</span>
            </Show>
          </div>
        </Show>
      </div>
    </div>
  );
}
