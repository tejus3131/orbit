// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { For, Show, createEffect, createMemo, createSignal, flush } from 'solid-js';

import { CardFace } from './CardFace';
import { QuickAdd } from './QuickAdd';
import { Icon } from '../ui/Icon';
import { Menu, type MenuItem } from '../ui/Popover';
import { FOCUS } from '../ui/styles';
import { PendingBadge } from '../PendingBadge';
import { type RemoteDrag } from '../../lib/presence';
import { type CardView, type ListRow } from '../../lib/boards';
import { warmCardStreams } from '../../lib/prefetch';
import {
  CARD_ESTIMATE_PX,
  CARD_GAP_PX,
  WINDOW_SIZE,
  WINDOW_THRESHOLD,
  windowForScroll,
  windowRange,
} from './windowed-cards';

import { type Member } from '../../lib/workspaces';

const CARD = 'rounded-orb-md border bg-orb-surface p-orb-3 text-orb-md shadow-orb-1';
const GHOST = `pointer-events-none shrink-0 border-orb-line opacity-70 ${CARD}`;
const PEER = `pointer-events-none relative shrink-0 border-2 border-orb-warning ${CARD}`;
const SLOT = 'shrink-0 rounded-orb-md border-2 border-dashed border-orb-accent-strong bg-orb-sel';
const PEER_SLOT =
  'flex shrink-0 items-center justify-center rounded-orb-md border-2 border-dashed border-orb-warning bg-orb-warning-tint';
const PEER_LABEL = 'truncate px-orb-2 text-orb-xs font-medium text-orb-text';
const PEER_TAG =
  'absolute -top-2 left-2 rounded-orb-full bg-orb-warning-tint px-1.5 py-0.5 text-orb-xs font-medium text-orb-text';
const FINISHES = 'Cards moved here are finished';
// Where a dragged list will land, above or below this one.
const EDGE = 'pointer-events-none absolute inset-x-0 h-1 rounded-orb-full bg-orb-accent-strong';
const HEAD_BUTTON = `rounded-orb-sm p-1 hover:bg-orb-bg-2 hover:text-orb-text ${FOCUS}`;

/** A card's full rendered content — everything a non-hovered card shows
 *  (title, meta row, description indicator, unseen badge). Shared by the
 *  real card article and the drag previews, so a preview IS the card it
 *  stands for: same content, same height, just inert — previews pass no
 *  onOpenDetails and sit inside pointer-events-none. */
export function BoardColumn(props: {
  list: ListRow;
  cards: CardView[];
  members: Member[];
  /** Open cards in the list, when `cards` is a filtered part of them. */
  total?: number;
  dragging: string | null;
  remoteDrag: RemoteDrag | null;
  dropHint: number | null;
  /** The dragged card's height — the ghost opens exactly that much space. */
  dragHeight: number | null;
  /** Another viewer's hover slot in this column (their ghost, live). */
  remoteDropHint: number | null;
  /** The dragged card itself — the ghost renders it as a live preview. */
  draggedCard: CardView | null;
  /** The remote-dragged card, when this board's view has it. */
  remoteDragCard: CardView | null;
  isTemp: boolean;
  canEdit: boolean;
  /** Cards with an in-flight outbox op (the pending badge resolves on ack). */
  isSaving: (cardId: string) => boolean;
  /** Entities whose op just failed and reverted — the flash highlight
   *  where they reappear (#121). Card ids and this list's id both count. */
  wasReverted: (entityId: string) => boolean;
  adding: boolean;
  onDragStart: (cardId: string, height: number) => void;
  onDragEnd: () => void;
  onDrop: (index: number, cardId: string | null) => void;
  onHover: (index: number) => void;
  onAdd: () => void;
  onCancelAdd: () => void;
  onSubmitAdd: (title: string, open: boolean) => void;
  onRemove: () => void;
  onRename: (name: string) => void;
  onOpenCard: (cardId: string, clientOp: string | null) => void;
  /** Resolve (hide) the card — the time capsule's delete (0059). */
  onResolveCard: (cardId: string) => void;
  /** Per-device collapse state (a preference — "hide the done pile"). */
  collapsed: boolean;
  /** Other lists share this one's column. */
  stacked?: boolean;
  /** What the list's menu offers; empty for someone who only views. */
  menu?: readonly MenuItem[];
  /** The edge a dragged list would land on. */
  dropEdge?: 'before' | 'after' | null;
  moving?: boolean;
  onListDragStart?: () => void;
  onListDragEnd?: () => void;
  onToggleCollapse: () => void;
}) {
  const [renaming, setRenaming] = createSignal(false);
  const [confirming, setConfirming] = createSignal(false);
  let addButton: HTMLButtonElement | undefined;

  // #267 rule 4 — the app already knows this delete will be refused (a
  // list with OPEN cards can't be deleted, #268): say why before the
  // click instead of failing after it. The resolved pile never blocks
  // (those cards stay, with their history).
  const total = () => props.total ?? props.cards.length;
  const openBlocked = () => total() > 0;

  // The glide: when the ghost placeholder opens, moves or closes, the
  // cards around it shift — FLIP-animating them makes the space open
  // smoothly instead of snapping, and the dropped card rides the same
  // animation from its old spot into the opened one. Measured with
  // offsetTop — LAYOUT position, immune to CSS transforms — because
  // getBoundingClientRect reflects an in-flight glide, and feeding that
  // back in compounds garbage deltas (the vanish glitch). The dropHint
  // setter dedupes identical indexes, so passes run only on real moves.
  const lastTops = new Map<string, number>();
  // Cards that left layout (the dragged source hides while its ghost
  // represents it) — measured tops would be garbage (offsetTop 0), and
  // the pre-hide top must survive so the reappearing card settles into
  // the ghost's slot instead of flying in from its old position.
  const hiddenIds = new Set<string>();
  createEffect(
    () => (props.dropHint, props.remoteDropHint, props.cards, props.dragging),
    () => {
      const els = document.querySelectorAll<HTMLElement>(
        `[data-column="${props.list.id}"] [data-card-id]`,
      );
      const seen = new Set<string>();
      for (const el of els) {
        const id = el.dataset.cardId!;
        seen.add(id);
        // Hidden (display:none): no layout, nothing to animate — remember
        // it was hidden so its return lands without a phantom glide.
        if (el.offsetHeight === 0) {
          hiddenIds.add(id);
          continue;
        }
        const top = el.offsetTop;
        if (hiddenIds.has(id)) {
          // Reappeared: the ghost already held this slot — settle in place.
          hiddenIds.delete(id);
          lastTops.set(id, top);
          continue;
        }
        const prev = lastTops.get(id);
        lastTops.set(id, top);
        if (prev === undefined || prev === top) continue;
        el.style.transition = 'none';
        el.style.transform = `translateY(${prev - top}px)`;
        void el.offsetHeight; // reflow — the inverted position commits
        el.style.transition = 'transform 160ms ease-out';
        el.style.transform = '';
        // Clear the inline transition once the glide lands: an inline
        // style beats the Tailwind transition class, and a lingering one
        // makes this card's hover border/shadow animate instantly.
        el.addEventListener(
          'transitionend',
          () => {
            el.style.transition = '';
          },
          { once: true },
        );
      }
      // Prune cards gone from the column (deleted, moved away) — the map
      // stays column-sized over a long session.
      for (const id of lastTops.keys()) if (!seen.has(id)) lastTops.delete(id);
      for (const id of hiddenIds.keys()) if (!seen.has(id)) hiddenIds.delete(id);
    },
  );

  // Where in this column a pointer sits: the index the dropped card takes.
  // Measured in LAYOUT space (offsetTop, immune to the FLIP's in-flight
  // glide transforms) with the ghost's footprint subtracted from every
  // card at or below its slot — the pointer's own placeholder can never
  // move the goalposts it is measured against, and a mid-glide dragover
  // reads the settled position, not the animating one.
  const indexAt = (clientY: number): number => {
    const container = document.querySelector<HTMLElement>(
      `[data-column="${props.list.id}"] [data-cards-scroll]`,
    );
    if (!container) return 0;
    const els = container.querySelectorAll<HTMLElement>('[data-card]');
    // The dragged source hides (display:none) but stays counted here: the
    // slot space must stay the full list planDrop indexes into. Its
    // degenerate midpoint (anchor + 0 + 0) can never win a comparison for
    // a pointer inside the column, so its slot is skipped naturally and
    // the hidden card never corrupts the measurement.
    // Viewport anchor of the container's content — transform-immune (the
    // container itself never glides; only cards do).
    const anchor =
      container.getBoundingClientRect().top - container.scrollTop - container.offsetTop;
    const ghost = container.querySelector<HTMLElement>('[data-drop-placeholder]');
    // Single-drag design: only the FIRST placeholder is compensated — a
    // concurrent peer ghost in this column can skew slots near it by one
    // (self-corrects as ghosts move). If multi-drag ever becomes real,
    // sum every placeholder's height instead.
    const shift = ghost ? ghost.offsetHeight + 8 : 0; // + the flex gap-2
    const ghostAt = props.dropHint ?? -1;
    let index = els.length;
    for (let i = 0; i < els.length; i++) {
      const el = els[i]!;
      const mid = anchor + el.offsetTop + el.offsetHeight / 2;
      if (clientY < (i >= ghostAt ? mid - shift : mid)) {
        index = i;
        break;
      }
    }
    return index;
  };

  // ── windowed rendering (card #139, perf rule 10) ─────────────────────
  // A long column paints a window around the scroll position, not the
  // world. The estimate starts at the ghost fallback height and is
  // replaced by the measured average of the rendered cards (the
  // refinement effect below), so the spacers that stand in for
  // off-window cards track the real row pitch after the first paint.
  let estimate = CARD_ESTIMATE_PX;
  const [win, setWin] = createSignal<[number, number]>([0, WINDOW_SIZE]);
  // Drags measure and animate the FULL list (indexAt, the FLIP pass,
  // the ghosts) — the window disengages while any drag is live, here or
  // on a peer's column. Windowing is for idle browsing and cold paints.
  const windowed = () =>
    props.cards.length > WINDOW_THRESHOLD &&
    props.dragging === null &&
    props.dropHint === null &&
    props.remoteDrag === null &&
    props.remoteDropHint === null;
  const rendered = createMemo(() => {
    const cards = props.cards;
    if (!windowed()) return { start: 0, end: cards.length, slice: cards };
    const { start, end } = windowRange(cards.length, win());
    return { start, end, slice: cards.slice(start, end) };
  });
  const onCardsScroll = () => {
    if (!windowed()) return;
    const el = document.querySelector<HTMLElement>(
      `[data-column="${props.list.id}"] [data-cards-scroll]`,
    );
    if (!el) return;
    const [start, end] = windowForScroll(el.scrollTop, el.clientHeight, estimate);
    setWin((prev) => (start === prev[0] && end === prev[1] ? prev : [start, end]));
  };
  // Refine the estimate from the cards actually on screen — offsetTop
  // reads force one layout per window move, on long columns only.
  createEffect(
    () => [rendered().start, rendered().end, windowed()] as const,
    () => {
      const el = document.querySelector<HTMLElement>(
        `[data-column="${props.list.id}"] [data-cards-scroll]`,
      );
      if (!el) return;
      const cards = el.querySelectorAll<HTMLElement>('[data-card]');
      if (cards.length === 0) return;
      let total = 0;
      for (const card of cards) total += card.offsetHeight;
      estimate = total / cards.length + CARD_GAP_PX;
    },
  );

  // A list folded away on its own is a strip as tall as the board; in a
  // shared column its header row is all that stays.
  const strip = () => props.collapsed && !props.stacked;
  const startListDrag = (event: DragEvent) => {
    event.dataTransfer?.setData('text/plain', props.list.name);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    props.onListDragStart?.();
  };
  const canDragList = () => (props.canEdit && !props.isTemp && !renaming() ? 'true' : undefined);
  const finishesMark = () => (
    <Show when={props.list.resolves_cards}>
      <span role="img" aria-label={FINISHES} title={FINISHES} class="text-orb-success">
        <Icon name="check-circle" />
      </span>
    </Show>
  );

  return (
    <section
      data-column={props.list.id}
      class={[
        'group/list relative flex flex-col rounded-orb-lg bg-orb-bg-1',
        strip() ? 'w-10 flex-1' : 'w-[85vw] max-w-72',
        props.collapsed ? 'shrink-0' : 'min-h-36 flex-1 basis-0',
        // A folded list shows no slot for the card held over it.
        { 'ring-2 ring-orb-accent-strong': props.collapsed && props.dropHint !== null },
        { 'opacity-50': !!props.moving },
        { 'animate-pulse': props.isTemp, 'flash-revert': props.wasReverted(props.list.id) },
      ]}
      onDragOver={(event) => {
        if (!props.dragging) return;
        event.preventDefault();
        props.onHover(indexAt(event.clientY));
      }}
      onDrop={(event) => {
        event.preventDefault();
        props.onDrop(indexAt(event.clientY), props.dragging);
      }}
    >
      <Show when={props.dropEdge}>
        {(edge) => <span class={[EDGE, edge() === 'before' ? '-top-0.5' : '-bottom-0.5']} />}
      </Show>
      <Show when={strip()}>
        <button
          type="button"
          title="Expand list"
          aria-label={`Expand list ${props.list.name}, ${total()} open`}
          aria-expanded="false"
          draggable={canDragList()}
          onDragStart={startListDrag}
          onDragEnd={() => props.onListDragEnd?.()}
          onClick={props.onToggleCollapse}
          class={`flex min-h-0 flex-1 flex-col items-center gap-orb-2 rounded-orb-lg py-orb-2 text-orb-text-3 hover:bg-orb-bg-2 hover:text-orb-text ${FOCUS}`}
        >
          <Icon name="caret-right" />
          <span class="text-orb-xs tabular-nums">{total()}</span>
          {finishesMark()}
          <span class="min-h-0 truncate text-orb-md font-semibold text-orb-text [writing-mode:vertical-rl]">
            {props.list.name}
          </span>
        </button>
      </Show>
      <Show when={!strip()}>
        <header
          draggable={canDragList()}
          onDragStart={startListDrag}
          onDragEnd={() => props.onListDragEnd?.()}
          class={[
            'flex items-center justify-between gap-orb-2 px-orb-2 pt-orb-2',
            { 'pb-orb-2': props.collapsed, 'cursor-grab active:cursor-grabbing': !!canDragList() },
          ]}
        >
          <Show
            when={!renaming()}
            fallback={
              <form
                class="flex-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
                  if (name) props.onRename(name);
                  setRenaming(false);
                }}
              >
                <input
                  name="name"
                  aria-label="List name"
                  value={props.list.name}
                  class="w-full px-2 py-0.5 text-sm font-semibold"
                  autofocus
                  onBlur={() => setRenaming(false)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setRenaming(false);
                  }}
                />
              </form>
            }
          >
            <div class="flex min-w-0 items-center gap-orb-1">
              <Show
                when={props.canEdit}
                fallback={
                  <span class="truncate px-1.5 py-0.5 text-orb-md font-semibold text-orb-text">
                    {props.list.name}
                  </span>
                }
              >
                <button
                  type="button"
                  class={`truncate rounded-orb-sm px-1.5 py-0.5 text-orb-md font-semibold text-orb-text hover:bg-orb-bg-2 ${FOCUS}`}
                  title="Rename list"
                  onClick={() => setRenaming(true)}
                >
                  {props.list.name}
                </button>
              </Show>
              <span class="text-orb-xs tabular-nums text-orb-text-3">
                {props.cards.length === total() ? total() : `${props.cards.length} of ${total()}`}
              </span>
              {finishesMark()}
            </div>
          </Show>
          <div class="flex shrink-0 items-center gap-orb-1 text-orb-text-3">
            <button
              type="button"
              title={props.collapsed ? 'Expand list' : 'Collapse list'}
              aria-label={props.collapsed ? 'Expand list' : 'Collapse list'}
              aria-expanded={props.collapsed ? 'false' : 'true'}
              class={HEAD_BUTTON}
              onClick={props.onToggleCollapse}
            >
              <Icon name={props.collapsed ? 'caret-right' : 'caret-down'} />
            </button>
            <Show when={props.canEdit && !props.isTemp && props.menu?.length}>
              <span data-list-menu class="contents">
                <Menu
                  button={<Icon name="dots-three" />}
                  label={`Options for ${props.list.name}`}
                  variant="ghost"
                  size="sm"
                  items={props.menu ?? []}
                />
              </span>
            </Show>
            <Show
              when={!confirming()}
              fallback={
                <button
                  type="button"
                  class="rounded-orb-sm bg-orb-danger-tint px-1.5 py-0.5 text-orb-xs font-medium text-orb-danger"
                  onClick={() => props.onRemove()}
                >
                  Sure?
                </button>
              }
            >
              <Show when={props.canEdit}>
                <button
                  type="button"
                  aria-disabled={openBlocked() ? 'true' : undefined}
                  title={
                    openBlocked()
                      ? 'This list still has open cards — move or resolve them first'
                      : 'Delete list'
                  }
                  aria-label="Delete list"
                  class={[
                    HEAD_BUTTON,
                    'opacity-0 hover:text-orb-danger group-hover/list:opacity-100 focus-visible:opacity-100',
                    openBlocked()
                      ? 'pointer-events-none group-hover/list:opacity-40 pointer-coarse:opacity-40'
                      : 'pointer-coarse:opacity-100',
                  ]}
                  onClick={() => setConfirming(true)}
                >
                  <Icon name="x" />
                </button>
              </Show>
            </Show>
          </div>
        </header>
      </Show>

      <Show when={!props.collapsed}>
        <div
          data-cards-scroll
          data-scroll-area={`list:${props.list.id}`}
          // Keyboard-reachable (#181/axe scrollable-region-focusable): a
          // windowed long column is a real scroll region — arrows and
          // PgUp/PgDn must move it without a pointer.
          tabindex="0"
          class="flex flex-1 flex-col gap-2 overflow-y-auto p-orb-2"
          onScroll={onCardsScroll}
        >
          {/* Windowed rendering (card #139): long columns render a window
              around the scroll position; the spacers stand in for the
              off-window cards so the scroll geometry stays honest. Drags
              disengage the window (above), so the ghost slots below keep
              their full-list index space. */}
          <Show when={rendered().start > 0}>
            <div
              aria-hidden="true"
              class="shrink-0"
              style={{ height: `${rendered().start * estimate}px` }}
            />
          </Show>
          <For each={rendered().slice}>
            {(card, index) => (
              <>
                <Show when={props.dropHint === index()}>
                  {/* The ghost is the card itself: a faded, inert clone of
                    the dragged card (Trello's placeholder) gliding where
                    the drop would land — hover the original spot and the
                    card appears to never have left. Fixed height = the
                    real card's measured height, so the drop handoff is a
                    1:1 swap. shrink-0: a scrolling column is over-full
                    and flex compresses contentless children to their
                    border — without it the ghost collapses to a line. */}
                  <Show
                    when={props.draggedCard}
                    fallback={
                      <div
                        data-drop-placeholder
                        class={SLOT}
                        style={{ height: `${props.dragHeight ?? 72}px` }}
                      />
                    }
                  >
                    {(card) => (
                      <div
                        data-drop-placeholder
                        class={GHOST}
                        style={{ height: `${props.dragHeight ?? 72}px` }}
                      >
                        <CardFace card={card()} members={props.members} />
                      </div>
                    )}
                  </Show>
                </Show>
                <Show
                  when={props.remoteDropHint === index() && props.remoteDropHint !== props.dropHint}
                >
                  {/* A peer's card in flight: their live preview clone —
                    amber-ringed with the mover's name, so viewers watch
                    the card itself move. Dashed fallback when this view
                    can't see the card (e.g. a still-materializing temp).
                    Skipped when the local ghost already occupies the slot. */}
                  <Show
                    when={props.remoteDragCard}
                    fallback={
                      <div
                        data-drop-placeholder
                        class={PEER_SLOT}
                        style={{ height: `${props.remoteDrag?.height ?? 72}px` }}
                      >
                        <span class={PEER_LABEL}>{props.remoteDrag?.name} moving…</span>
                      </div>
                    }
                  >
                    {(card) => (
                      <div
                        data-drop-placeholder
                        class={PEER}
                        style={{ height: `${props.remoteDrag?.height ?? 72}px` }}
                      >
                        <span class={PEER_TAG}>{props.remoteDrag?.name} moving…</span>
                        <CardFace card={card()} members={props.members} />
                      </div>
                    )}
                  </Show>
                </Show>
                <article
                  data-card
                  data-card-id={card.id}
                  data-scroll-item={card.id}
                  draggable={props.canEdit ? 'true' : undefined}
                  // The pointer journey (card #139): the drawer's two
                  // streams warm while the card is under the cursor —
                  // idle-time, deduped, warm-if-missing — so the click
                  // paints the drawer from the cache.
                  onMouseEnter={() => warmCardStreams(card.id)}
                  onDragStart={(event) => {
                    if (!props.canEdit) return;
                    const transfer = event.dataTransfer;
                    if (transfer) {
                      transfer.effectAllowed = 'move';
                      transfer.setData('text/plain', card.id);
                    }
                    props.onDragStart(card.id, event.currentTarget.getBoundingClientRect().height);
                  }}
                  onDragEnd={props.onDragEnd}
                  onClick={() => props.onOpenCard(card.id, card.client_op)}
                  tabindex="0"
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
                    event.preventDefault();
                    props.onOpenCard(card.id, card.client_op);
                  }}
                  class={[
                    `group relative cursor-pointer border-orb-line transition-colors hover:border-orb-line-2 active:cursor-grabbing ${CARD} ${FOCUS}`,
                    // Trello model: while dragged, the source card leaves the
                    // list (display:none — zero space) so the ghost is its ONLY
                    // representation; hover the original spot and the ghost is
                    // the one placeholder there, never shadow + ghost both.
                    // The element stays in the DOM so dragend always fires,
                    // and indexAt/planDrop keep their shared full-list index
                    // space (the hidden card's degenerate midpoint can never
                    // win a comparison for a pointer inside the column).
                    // …and for peers the whole drag through: the dragstart
                    // broadcast carries the card's home slot, so its preview
                    // appears at the original spot from the first message —
                    // the card hides for the ENTIRE drag, never reappearing
                    // "at home" while the hover travels other lists.
                    {
                      hidden: props.dragging === card.id || props.remoteDrag?.cardId === card.id,
                      // A failed op just reverted — flash where it
                      // reappeared (#121).
                      'flash-revert': props.wasReverted(card.id),
                    },
                  ]}
                >
                  <CardFace card={card} members={props.members} />
                  {/* The pending badge (#146): this card has an outbox op in
                      flight — it resolves (disappears) on the ack. */}
                  <PendingBadge when={props.isSaving(card.id)} class="absolute -top-2 right-2" />
                  <Show when={props.canEdit}>
                    <button
                      type="button"
                      title="Resolve card — hides it from the board, nothing is deleted"
                      aria-label="Finish card"
                      class={`absolute right-2 top-2 hidden rounded-orb-sm bg-orb-surface p-0.5 text-orb-text-3 hover:text-orb-success group-focus-within:block group-hover:block ${FOCUS}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        props.onResolveCard(card.id);
                      }}
                    >
                      <Icon name="check-circle" />
                    </button>
                  </Show>
                </article>
              </>
            )}
          </For>
          <Show when={rendered().end < props.cards.length}>
            <div
              aria-hidden="true"
              class="shrink-0"
              style={{ height: `${(props.cards.length - rendered().end) * estimate}px` }}
            />
          </Show>
          <Show when={props.dropHint === props.cards.length && props.cards.length > 0}>
            <Show
              when={props.draggedCard}
              fallback={
                <div
                  data-drop-placeholder
                  class={SLOT}
                  style={{ height: `${props.dragHeight ?? 72}px` }}
                />
              }
            >
              {(card) => (
                <div
                  data-drop-placeholder
                  class={GHOST}
                  style={{ height: `${props.dragHeight ?? 72}px` }}
                >
                  <CardFace card={card()} members={props.members} />
                </div>
              )}
            </Show>
          </Show>
          <Show
            when={
              props.remoteDropHint === props.cards.length && props.remoteDropHint !== props.dropHint
            }
          >
            {/* A peer hovering past the last card — no length guard, unlike
              the local site: an empty column has no ringed source card to
              signal the drag, so the preview is the only thing peers see. */}
            <Show
              when={props.remoteDragCard}
              fallback={
                <div
                  data-drop-placeholder
                  class={PEER_SLOT}
                  style={{ height: `${props.remoteDrag?.height ?? 72}px` }}
                >
                  <span class={PEER_LABEL}>{props.remoteDrag?.name} moving…</span>
                </div>
              }
            >
              {(card) => (
                <div
                  data-drop-placeholder
                  class={PEER}
                  style={{ height: `${props.remoteDrag?.height ?? 72}px` }}
                >
                  <span class={PEER_TAG}>{props.remoteDrag?.name} moving…</span>
                  <CardFace card={card()} members={props.members} />
                </div>
              )}
            </Show>
          </Show>
        </div>
        {/* Add-card (editors only), in the column FOOTER, outside the cards'
            scroll container: a windowed column (#139) stands in spacer
            height for its off-window cards, so an in-flow button would sit
            thousands of pixels below the fold. Viewers see no editing
            surface at all. */}
        <Show when={props.canEdit}>
          <Show
            when={props.adding}
            fallback={
              <button
                ref={(el) => {
                  addButton = el;
                }}
                type="button"
                class={`flex items-center gap-orb-1 rounded-orb-sm px-orb-3 py-orb-2 text-left text-orb-md text-orb-text-3 hover:bg-orb-bg-2 hover:text-orb-text pointer-coarse:min-h-11 ${FOCUS}`}
                onClick={() => props.onAdd()}
              >
                + Add card
              </button>
            }
          >
            <QuickAdd
              listId={props.list.id}
              onClose={() => {
                props.onCancelAdd();
                // The button is back once the box is gone; focus returns to it.
                flush();
                addButton?.focus();
              }}
              onSubmit={(title, open) => {
                props.onSubmitAdd(title, open);
                // A local add lands at the column's END — on a windowed
                // long column (#139) that can sit below the rendered
                // window, so scroll to it. Peer adds never scroll: only
                // the writer follows their own write. Two frames: the
                // optimistic row paints first, then the scroll lands.
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => {
                    const el = document.querySelector<HTMLElement>(
                      `[data-column="${props.list.id}"] [data-cards-scroll]`,
                    );
                    if (el) el.scrollTop = el.scrollHeight;
                  }),
                );
              }}
            />
          </Show>
        </Show>
      </Show>
    </section>
  );
}
