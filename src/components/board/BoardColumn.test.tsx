// BoardColumn's delete affordance (#267 rule 4): where the app already
// knows the server will refuse (a list with OPEN cards, #268's
// precondition), the control says why BEFORE the click instead of
// failing after it — and never lets a doomed send enter the queue.
// The resolve flow itself is pinned by the route's tests; this pins the
// gate.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { BoardColumn } from './BoardColumn';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import type { CardView, ListRow } from '../../lib/boards';
import type { RemoteDrag } from '../../lib/presence';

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

const openCard = (id: string): CardView => ({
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

/** The delete control: the × in the list header (the confirm state is a
 *  different button). */
const deleteControl = (utils: ReturnType<typeof harness>, title: string) => utils.getByTitle(title);

const harness = (cards: CardView[]) => {
  const onRemove = vi.fn();
  // The card faces read the entity store now (#134) — the board page
  // always provides one; the harness mirrors it.
  const store = createEntityStore();
  const utils = render(() => (
    <EntityContext value={store}>
      <BoardColumn
        list={list()}
        cards={cards}
        members={[]}
        dragging={null}
        remoteDrag={null as RemoteDrag | null}
        dropHint={null}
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
        onRemove={onRemove}
        onRename={vi.fn()}
        onOpenCard={vi.fn()}
        onResolveCard={vi.fn()}
        collapsed={false}
        onToggleCollapse={vi.fn()}
      />
    </EntityContext>
  ));
  return { ...utils, onRemove, store };
};

describe('BoardColumn delete gate (#267 rule 4)', () => {
  it('a list with open cards disables the delete and says why before the click', () => {
    const utils = harness([openCard('c1')]);
    const control = deleteControl(
      utils,
      'This list still has open cards — move or resolve them first',
    );
    expect(control).toHaveAttribute('aria-disabled', 'true');
    // The blocked control never starts the confirm (and a send is
    // never dispatched from it).
    fireEvent.click(control);
    expect(utils.queryByText('Sure?')).toBeNull();
    expect(utils.onRemove).not.toHaveBeenCalled();
  });

  it('an empty list deletes normally: the confirm step still guards the send', () => {
    const utils = harness([]);
    const control = deleteControl(utils, 'Delete list');
    expect(control).not.toHaveAttribute('aria-disabled');
    fireEvent.click(control);
    flush();
    expect(utils.getByText('Sure?')).not.toBeNull();
    fireEvent.click(utils.getByText('Sure?'));
    flush();
    expect(utils.onRemove).toHaveBeenCalledOnce();
  });
});
