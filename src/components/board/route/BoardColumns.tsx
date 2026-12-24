// Extracted from the board route (card #137): the columns area — the
// board's panel boundary, the horizontal scroller, the per-list
// BoardColumn wiring (drag-and-drop included) and AddList. A panel is its
// own module so the route stays a wiring file (L5 rule 6); the JSX is the
// route's, verbatim — every read still happens through the same
// accessors, and the drag handlers still run the route's drag state.
import { createEffect, createMemo, For, Show } from 'solid-js';

import { AddList } from '../AddList';
import { BoardColumn } from '../BoardColumn';
import { PanelBoundary } from '../../PanelBoundary';
import { useEntities } from '../../../lib/entity-store';
import { columnCards } from './column-membership';
import { revealColumn } from './reveal-column';
import { fullIndex } from '../../../lib/board-filters';
import type { BoardActions } from './create-board-actions';
import type { BoardFilterState } from './create-board-filters';
import type { BoardOps } from './create-board-ops';
import type { BoardSync } from './create-board-sync';
import type { BoardUi } from './create-board-ui';

export function BoardColumns(props: {
  view: BoardSync['view'];
  detail: BoardActions['detail'];
  presence: BoardSync['presence'];
  engine: BoardSync['engine'];
  canEdit: () => boolean;
  addCard: BoardOps['addCard'];
  addList: BoardOps['addList'];
  moveCard: BoardOps['moveCard'];
  removeList: BoardOps['removeList'];
  renameList: BoardOps['renameList'];
  toggleResolve: BoardOps['toggleResolve'];
  openCard: BoardUi['openCard'];
  openCardId: BoardUi['openCardId'];
  dragging: BoardUi['dragging'];
  dropHint: BoardUi['dropHint'];
  dragHeight: BoardUi['dragHeight'];
  setDropHint: BoardUi['setDropHint'];
  addingIn: BoardUi['addingIn'];
  setAddingIn: BoardUi['setAddingIn'];
  collapsedLists: BoardUi['collapsedLists'];
  toggleListCollapse: BoardUi['toggleListCollapse'];
  onDragStart: BoardUi['onDragStart'];
  onDragEnd: BoardUi['onDragEnd'];
  finishDrag: BoardUi['finishDrag'];
  filters: BoardFilterState;
}) {
  // The columns read the STORE's membership index (#134): a drag writes
  // the store row and its index in the same pass as the view, so the
  // column re-sorts in that frame — the view slice threaded through a
  // filter is the staleness bug ui-data.md names. The view keeps only
  // its provisional (temp-id) rows, which the store cannot have yet.
  const entities = useEntities();
  let scroller: HTMLDivElement | undefined;
  // The card panel narrows the board, which can hide the very list the card
  // was opened from. Only opening a card may move the board: a card moving
  // list, or the board changing, must not.
  createEffect(
    () => {
      const cardId = props.openCardId();
      return { cardId, listId: props.view().cards.find((c) => c.id === cardId)?.list_id };
    },
    ({ cardId, listId }, was) => {
      if (scroller && listId && cardId !== was?.cardId) revealColumn(scroller, listId);
    },
  );
  return (
    // The board's panel boundary (card #118): a failure in the
    // columns takes the scroll area alone — the header (rename,
    // chat, settings, presence) stays interactive.
    <PanelBoundary name="board" route="board">
      <div
        ref={(el) => {
          scroller = el;
        }}
        data-board-scroll
        data-scroll-area="board"
        class="flex flex-1 gap-orb-3 overflow-x-auto p-orb-3 max-sm:snap-x max-sm:snap-proximity"
      >
        <For each={props.view().lists}>
          {(list) => {
            const all = createMemo(() =>
              columnCards({
                cardsOfList: entities.cardsOfList,
                viewCards: props.view().cards,
                isTemp: (cardId) => props.engine.isTemp(cardId),
                listId: list.id,
              }),
            );
            const shown = createMemo(() =>
              props.filters.active() ? all().filter(props.filters.shows) : all(),
            );
            return (
              <BoardColumn
                list={list}
                cards={shown()}
                total={all().length}
                members={props.detail().members}
                dragging={props.dragging()}
                remoteDrag={
                  props.presence.remoteDrag()?.cardId === undefined
                    ? null
                    : props.presence.remoteDrag()
                }
                dropHint={props.dropHint()?.listId === list.id ? props.dropHint()!.index : null}
                dragHeight={props.dragHeight()}
                // The peer ghost: another viewer's hover slot in THIS
                // column, in the same full-list index space every column
                // renders (the mover broadcasts the slot their own column
                // measured — both sides count the same cards).
                remoteDropHint={
                  props.presence.remoteDrag()?.listId === list.id
                    ? (props.presence.remoteDrag()!.index ?? null)
                    : null
                }
                // The preview renders the actual card data — the ghost is
                // the card, not a placeholder shape.
                draggedCard={
                  props.dragging()
                    ? (props.view().cards.find((c) => c.id === props.dragging()) ?? null)
                    : null
                }
                remoteDragCard={
                  props.presence.remoteDrag()?.cardId
                    ? (props
                        .view()
                        .cards.find((c) => c.id === props.presence.remoteDrag()!.cardId) ?? null)
                    : null
                }
                isTemp={props.engine.isTemp(list.id)}
                canEdit={props.canEdit()}
                isSaving={(cardId) => props.engine.isSaving(cardId)}
                wasReverted={(entityId) => props.engine.reverted(entityId)}
                onDragStart={props.onDragStart}
                onDragEnd={props.onDragEnd}
                onDrop={(index, cardId) => {
                  // No end broadcast here by design: the spec guarantees a
                  // dragend on the source right after drop, and onDragEnd
                  // is the single place that clears peers' ghost state.
                  props.finishDrag();
                  // Cards still materializing can't be dragged yet (their
                  // real id hasn't been echoed) — the drop is a no-op.
                  if (cardId && props.canEdit() && !props.engine.isTemp(cardId))
                    props.moveCard(cardId, list.id, fullIndex(all(), shown(), index));
                }}
                onHover={(index) =>
                  // Identical index → identical value: dragover fires per
                  // mouse-move, and a fresh object per event re-renders and
                  // re-runs the FLIP pass constantly (the glitch storm).
                  props.setDropHint((prev) =>
                    prev?.listId === list.id && prev.index === index
                      ? prev
                      : { listId: list.id, index },
                  )
                }
                adding={props.addingIn() === list.id}
                onAdd={() => props.setAddingIn(list.id)}
                onCancelAdd={() => props.setAddingIn(null)}
                onSubmitAdd={(title, open) => {
                  const added = props.addCard(list.id, title);
                  props.filters.keep(added.clientOp);
                  if (!open) return;
                  props.setAddingIn(null);
                  props.openCard(added.tempId, added.clientOp);
                }}
                onRemove={() => props.removeList(list.id)}
                onRename={(name) => props.renameList(list.id, name)}
                onOpenCard={(cardId, clientOp) => props.openCard(cardId, clientOp)}
                onResolveCard={(cardId) => props.toggleResolve(cardId, true)}
                collapsed={props.collapsedLists().has(list.id)}
                onToggleCollapse={() => props.toggleListCollapse(list.id)}
              />
            );
          }}
        </For>

        <Show when={props.canEdit()}>
          <AddList onAdd={props.addList} />
        </Show>
      </div>
    </PanelBoundary>
  );
}
