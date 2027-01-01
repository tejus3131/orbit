// Extracted from the board route (card #137): the columns area — the
// board's panel boundary, the horizontal scroller, the per-list
// BoardColumn wiring (drag-and-drop included) and AddList. A panel is its
// own module so the route stays a wiring file (L5 rule 6); the JSX is the
// route's, verbatim — every read still happens through the same
// accessors, and the drag handlers still run the route's drag state.
import { createEffect, createMemo, flush, For, Show } from 'solid-js';

import { AddList } from '../AddList';
import { BoardColumn } from '../BoardColumn';
import { PanelBoundary } from '../../PanelBoundary';
import { Skeleton } from '../../ui/Feedback';
import { useEntities } from '../../../lib/entity-store';
import { cardMenu } from './card-menu';
import { columnCards } from './column-membership';
import { createListDrag } from './create-list-drag';
import { listMenu } from './list-menu';
import { revealColumn } from './reveal-column';
import { columnsOf, type ListPlace } from '../../../lib/list-layout';
import { fullIndex } from '../../../lib/board-filters';
import type { ListRow } from '../../../lib/boards';
import type { BoardActions } from './create-board-actions';
import type { BoardFilterState } from './create-board-filters';
import type { BoardOps } from './create-board-ops';
import type { BoardSync } from './create-board-sync';
import type { BoardUi } from './create-board-ui';

function ColumnsSkeleton() {
  return (
    <div role="status" aria-label="Loading the board" class="flex gap-orb-3">
      <For each={[3, 2, 4]}>
        {(cards) => (
          <div class="flex w-[85vw] max-w-72 shrink-0 flex-col gap-orb-2 self-start rounded-orb-lg p-orb-2">
            <Skeleton class="h-5 w-24" />
            <For each={Array.from({ length: cards })}>{() => <Skeleton class="h-16 w-full" />}</For>
          </div>
        )}
      </For>
    </div>
  );
}

export function BoardColumns(props: {
  view: BoardSync['view'];
  detail: BoardActions['detail'];
  presence: BoardSync['presence'];
  engine: BoardSync['engine'];
  canEdit: () => boolean;
  addList: BoardOps['addList'];
  moveCard: BoardOps['moveCard'];
  removeList: BoardOps['removeList'];
  renameList: BoardOps['renameList'];
  moveList: BoardOps['moveList'];
  finishCardsIn: BoardOps['finishCardsIn'];
  onNewCard: (listId: string) => void;
  toggleResolve: BoardOps['toggleResolve'];
  updateCard: BoardOps['updateCard'];
  openCard: BoardUi['openCard'];
  openCardId: BoardUi['openCardId'];
  dragging: BoardUi['dragging'];
  draggingList: BoardUi['draggingList'];
  setDraggingList: BoardUi['setDraggingList'];
  dropHint: BoardUi['dropHint'];
  dragHeight: BoardUi['dragHeight'];
  setDropHint: BoardUi['setDropHint'];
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
  const cardActions = (cardId: string) => {
    const card = () => props.view().cards.find((entry) => entry.id === cardId);
    return cardMenu({
      card,
      boardId: props.view().board.id,
      workspaceId: props.view().board.workspace_id,
      lists: () => props.view().lists,
      members: () => props.detail().members,
      canEdit: props.canEdit() && !props.engine.isTemp(cardId),
      open: () => props.openCard(cardId, card()?.client_op ?? null),
      // Like from the open card: to the end of the list.
      move: (listId) =>
        props.moveCard(
          cardId,
          listId,
          props.view().cards.filter((entry) => entry.list_id === listId).length,
        ),
      update: (patch) => props.updateCard(cardId, patch),
      finish: () => props.toggleResolve(cardId, true),
    });
  };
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
  const columns = createMemo(() => columnsOf(props.view().lists));
  const waiting = () => !props.engine.resolved() && columns().length === 0;
  const listDrag = createListDrag({
    columns,
    dragging: props.draggingList,
    setDragging: props.setDraggingList,
    move: props.moveList,
  });
  // A list moved from its menu is drawn anew: show it, and give focus back.
  const moveFromMenu = (listId: string, place: ListPlace) => {
    props.moveList(listId, place);
    flush();
    if (!scroller) return;
    revealColumn(scroller, listId);
    scroller
      .querySelector<HTMLElement>(`[data-column="${CSS.escape(listId)}"] [data-list-menu] button`)
      ?.focus();
  };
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
        class="flex flex-1 gap-orb-3 overflow-x-auto p-orb-3 scroll-px-orb-3 max-sm:snap-x max-sm:snap-proximity"
        onDragOver={listDrag.onDragOver}
        onDrop={listDrag.onDrop}
      >
        {/* Nothing saved and nothing answered yet: an empty board would be a
            lie, and an "Add list" on it an invitation to a wrong start. */}
        <Show when={waiting()}>
          <ColumnsSkeleton />
        </Show>
        <For each={columns().map((column) => column.id)}>
          {(columnId) => {
            const lists = createMemo(
              () => columns().find((column) => column.id === columnId)?.lists ?? [],
            );
            // Nothing open in it: the column gives its width back, and its
            // lists stand under each other with their names sideways. More
            // than four would leave no room to read the names.
            const asStrips = () =>
              lists().length <= 4 && lists().every((list) => props.collapsedLists().has(list.id));
            // The side of this column a dragged list would stand on.
            const dropSide = () => {
              const hint = listDrag.hint();
              return hint && !hint.stack && lists().some((list) => list.id === hint.beside)
                ? hint.side
                : null;
            };
            return (
              <div data-list-column={columnId} class="relative flex shrink-0 snap-start">
                <Show when={dropSide()}>
                  {(side) => (
                    <span
                      class={[
                        'pointer-events-none absolute inset-y-0 w-1 rounded-orb-full bg-orb-accent-strong',
                        side() === 'before' ? '-left-2' : '-right-2',
                      ]}
                    />
                  )}
                </Show>
                <div class="flex min-h-0 flex-col gap-orb-2 overflow-y-auto">
                  {/* By id: the server's copy of a moved or renamed list must not
                      draw it anew and lose the focus and scroll in it. */}
                  <For each={lists().map((list) => list.id)}>
                    {(listId) => {
                      const list = createMemo<ListRow>(
                        (was) => lists().find((l) => l.id === listId) ?? was!,
                      );

                      const all = createMemo(() =>
                        columnCards({
                          cardsOfList: entities.cardsOfList,
                          viewCards: props.view().cards,
                          isTemp: (cardId) => props.engine.isTemp(cardId),
                          listId: listId,
                        }),
                      );
                      const shown = createMemo(() =>
                        props.filters.active() ? all().filter(props.filters.shows) : all(),
                      );
                      return (
                        <BoardColumn
                          list={list()}
                          cards={shown()}
                          total={all().length}
                          members={props.detail().members}
                          dragging={props.dragging()}
                          remoteDrag={
                            props.presence.remoteDrag()?.cardId === undefined
                              ? null
                              : props.presence.remoteDrag()
                          }
                          dropHint={
                            props.dropHint()?.listId === listId ? props.dropHint()!.index : null
                          }
                          dragHeight={props.dragHeight()}
                          // The peer ghost: another viewer's hover slot in THIS
                          // column, in the same full-list index space every column
                          // renders (the mover broadcasts the slot their own column
                          // measured — both sides count the same cards).
                          remoteDropHint={
                            props.presence.remoteDrag()?.listId === listId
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
                                  .cards.find(
                                    (c) => c.id === props.presence.remoteDrag()!.cardId,
                                  ) ?? null)
                              : null
                          }
                          isTemp={props.engine.isTemp(listId)}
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
                              props.moveCard(cardId, listId, fullIndex(all(), shown(), index));
                          }}
                          onHover={(index) =>
                            // Identical index → identical value: dragover fires per
                            // mouse-move, and a fresh object per event re-renders and
                            // re-runs the FLIP pass constantly (the glitch storm).
                            props.setDropHint((prev) =>
                              prev?.listId === listId && prev.index === index
                                ? prev
                                : { listId: listId, index },
                            )
                          }
                          onRemove={() => props.removeList(listId)}
                          onRename={(name) => props.renameList(listId, name)}
                          onOpenCard={(cardId, clientOp) => props.openCard(cardId, clientOp)}
                          onResolveCard={(cardId) => props.toggleResolve(cardId, true)}
                          cardMenu={cardActions}
                          collapsed={props.collapsedLists().has(listId)}
                          strip={asStrips()}
                          menu={listMenu({
                            columns: columns(),
                            list: list(),
                            move: (place) => moveFromMenu(listId, place),
                            finishCards: (on) => props.finishCardsIn(listId, on),
                            newCard: () => props.onNewCard(listId),
                          })}
                          moving={props.draggingList() === listId}
                          dropEdge={
                            listDrag.hint()?.stack && listDrag.hint()?.beside === listId
                              ? listDrag.hint()!.side
                              : null
                          }
                          onListDragStart={() => listDrag.start(listId)}
                          onListDragEnd={listDrag.end}
                          onToggleCollapse={() => props.toggleListCollapse(listId)}
                        />
                      );
                    }}
                  </For>
                </div>
              </div>
            );
          }}
        </For>

        <Show when={props.canEdit() && !waiting()}>
          <AddList onAdd={props.addList} />
        </Show>
      </div>
    </PanelBoundary>
  );
}
