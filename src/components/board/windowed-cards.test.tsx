// Windowed card columns (card #139, perf rule 10): the pure window math,
// and the render contract — a long column paints a window (the initial
// one, before any scroll), a short column paints the world exactly as
// before. The drag disengage is pinned too: a live drop hint forces the
// full render the drag machinery measures against.
import { describe, expect, it, vi } from 'vitest';
import { render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { BoardColumn } from './BoardColumn';
import {
  CARD_ESTIMATE_PX,
  WINDOW_SIZE,
  WINDOW_THRESHOLD,
  windowForScroll,
  windowRange,
} from './windowed-cards';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import type { CardView, ListRow } from '../../lib/boards';
import type { RemoteDrag } from '../../lib/presence';

describe('windowRange', () => {
  it('clamps a raw window to the list bounds', () => {
    expect(windowRange(100, [0, 32])).toEqual({ start: 0, end: 32 });
    expect(windowRange(100, [90, 130])).toEqual({ start: 90, end: 100 });
    expect(windowRange(100, [-5, 20])).toEqual({ start: 0, end: 20 });
  });

  it('a list that shrank under an open window clamps cleanly', () => {
    expect(windowRange(10, [40, 80])).toEqual({ start: 10, end: 10 });
    expect(windowRange(0, [0, 32])).toEqual({ start: 0, end: 0 });
  });

  it('end never lands before start', () => {
    expect(windowRange(100, [50, 20])).toEqual({ start: 50, end: 50 });
  });
});

describe('windowForScroll', () => {
  it('pads the visible range with the overscan on both sides', () => {
    // 760px of viewport at the 76px estimate ≈ 10 rows + 8 overscan each side.
    const [start, end] = windowForScroll(0, 760, CARD_ESTIMATE_PX);
    expect(start).toBe(0);
    expect(end - start).toBe(26);
  });

  it('a scrolled position opens the window around its row', () => {
    const [start] = windowForScroll(7600, 760, CARD_ESTIMATE_PX); // row 100
    expect(start).toBe(92); // 100 − 8 overscan, never negative
  });

  it('a zero/negative estimate can never divide by zero', () => {
    const [start, end] = windowForScroll(100, 500, 0);
    expect(Number.isFinite(start)).toBe(true);
    expect(end).toBeGreaterThan(start);
  });
});

// ── the render contract ─────────────────────────────────────────────────

const list = (): ListRow => ({
  id: 'l1',
  board_id: 'b1',
  name: 'To do',
  position: 1,
  created_at: '',
  client_op: null,
  description: '',
  deleted_at: null,
  deleted_by: null,
  column_id: 'col',
  resolves_cards: false,
});

const card = (id: string): CardView => ({
  id,
  board_id: 'b1',
  list_id: 'l1',
  title: id,
  description: '',
  position: 1,
  created_by: 'u1',
  created_at: '',
  updated_at: '',
  client_op: null,
  number: null,
  resolved_at: null,
  resolved_by: null,
  links: [],
  claim: null,
  status_line: '',
  needs_you: false,
  questions: [],
  comment_count: 0,
  last_comment_at: null,
  priority: null,
  tags: [],
  assignees: [],
});

const harness = (cards: CardView[], extra: { dropHint?: number | null } = {}) =>
  render(() => (
    <EntityContext value={createEntityStore()}>
      <BoardColumn
        list={list()}
        cards={cards}
        members={[]}
        dragging={null}
        remoteDrag={null as RemoteDrag | null}
        dropHint={extra.dropHint ?? null}
        dragHeight={null}
        remoteDropHint={null}
        draggedCard={null}
        remoteDragCard={null}
        isTemp={false}
        canEdit
        isSaving={() => false}
        wasReverted={() => false}
        adding={false}
        onDragStart={vi.fn()}
        onDragEnd={vi.fn()}
        onDrop={vi.fn()}
        onHover={vi.fn()}
        onAdd={vi.fn()}
        onCancelAdd={vi.fn()}
        onSubmitAdd={vi.fn()}
        onRemove={vi.fn()}
        onRename={vi.fn()}
        onOpenCard={vi.fn()}
        onResolveCard={vi.fn()}
        collapsed={false}
        onToggleCollapse={vi.fn()}
      />
    </EntityContext>
  ));

describe('BoardColumn windowing (#139)', () => {
  it('a long column renders the initial window, not the world', () => {
    const long = Array.from({ length: 120 }, (_, i) => card(`c${i}`));
    const utils = harness(long);
    flush();
    const painted = utils.container.querySelectorAll('[data-card]').length;
    expect(painted).toBe(WINDOW_SIZE);
    expect(painted).toBeLessThan(long.length);
    // The scroll geometry stands in for the off-window cards.
    expect(utils.container.querySelector('div[aria-hidden="true"]')).not.toBeNull();
    utils.unmount();
  });

  it('a short column renders every card, exactly as before', () => {
    const short = Array.from({ length: WINDOW_THRESHOLD - 1 }, (_, i) => card(`c${i}`));
    const utils = harness(short);
    flush();
    expect(utils.container.querySelectorAll('[data-card]').length).toBe(short.length);
    expect(utils.container.querySelector('div[aria-hidden="true"]')).toBeNull();
    utils.unmount();
  });

  it('a live drop hint disengages the window: the drag machinery measures the full list', () => {
    const long = Array.from({ length: 120 }, (_, i) => card(`c${i}`));
    const utils = harness(long, { dropHint: 60 });
    flush();
    expect(utils.container.querySelectorAll('[data-card]').length).toBe(long.length);
    utils.unmount();
  });
});
