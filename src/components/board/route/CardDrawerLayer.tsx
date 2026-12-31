// Extracted from the board route (card #137): the card drawer layer —
// the drawer's panel boundary and its CardDrawer wiring. A panel is its
// own module so the route stays a wiring file (L5 rule 6); the JSX is
// the route's, verbatim — every read still happens through the same
// accessors, and the callbacks still run the route's state.
import { Loading, Show } from 'solid-js';

import { PanelWaiting } from '../../LazyPanel';
import { PanelBoundary } from '../../PanelBoundary';
import { CardDrawer } from './lazy-panels';
import type { BoardActions } from './create-board-actions';
import type { BoardOps } from './create-board-ops';
import type { BoardSync } from './create-board-sync';
import type { BoardUi } from './create-board-ui';

export function CardDrawerLayer(props: {
  openCardId: BoardUi['openCardId'];
  setOpenCardId: BoardUi['setOpenCardId'];
  openCardOp: BoardUi['openCardOp'];
  openCardResolvedId: BoardUi['openCardResolvedId'];
  openCard: BoardUi['openCard'];
  view: BoardSync['view'];
  detail: BoardActions['detail'];
  crossCards: BoardUi['crossCards'];
  workspaceBoards: BoardUi['workspaceBoards'];
  canEdit: BoardOps['canEdit'];
  isWsAdmin: BoardActions['isWsAdmin'];
  myWsRole: BoardActions['myWsRole'];
  myTeamAdmin: BoardActions['myTeamAdminOnBoard'];
  relayMentionGrant: BoardActions['relayMentionGrant'];
  relayTeamMentionGrant: BoardActions['relayTeamMentionGrant'];
  me: BoardSync['me'];
  setHover: BoardUi['setHover'];
  toggleResolve: BoardOps['toggleResolve'];
  markCard: BoardOps['markCard'];
  moveCard: BoardOps['moveCard'];
  updateCard: BoardOps['updateCard'];
  postComment: BoardActions['postComment'];
  commentFailed: BoardActions['commentFailed'];
  commentBus: BoardSync['commentBus'];
  navigate: BoardSync['navigate'];
  panelWidth: BoardUi['panelWidth'];
}) {
  // Keyed on the card's client_op, which survives the temp → durable id
  // swap: another card is another drawer. Its engines, drafts and
  // queued rows must never carry over — offline, a card with nothing
  // saved would keep showing the previous card's comments.
  //
  // The panel itself is not keyed: were it to leave between two cards, the
  // board would widen for a moment and the browser would clamp its scroll,
  // moving the list out from under the pointer.
  return (
    <Show when={props.openCardId()}>
      <aside
        class="orb-panel flex flex-col border-l border-orb-line bg-orb-surface"
        aria-label="Card"
        style={props.panelWidth.width() === null ? {} : { width: `${props.panelWidth.width()}px` }}
      >
        <div
          class={`absolute -left-1 top-0 z-10 hidden h-full w-2 cursor-col-resize md:block ${props.panelWidth.dragging() ? 'bg-orb-line-2' : 'hover:bg-orb-line'}`}
          title="Drag to resize"
          onMouseDown={props.panelWidth.startDrag}
        />
        <Show when={props.openCardId() ? (props.openCardOp() ?? props.openCardId()) : null} keyed>
          {(_key) => (
            <PanelBoundary name="card-drawer" route="board">
              <Loading fallback={<PanelWaiting />}>
                <CardDrawer
                  boardId={props.view().board.id}
                  cardId={props.openCardId()!}
                  clientOp={props.openCardOp()}
                  cards={props.view().cards}
                  members={props.detail().members}
                  workspaceId={props.view().board.workspace_id ?? ''}
                  workspaceTags={props.detail().tags}
                  crossCards={props.crossCards()}
                  workspaceBoards={props.workspaceBoards()}
                  canEdit={props.canEdit()}
                  boardName={props.view().board.name}
                  accessDelegation={props.view().board.access_delegation}
                  isWsAdmin={props.isWsAdmin()}
                  myWsRole={props.myWsRole()}
                  myTeamAdmin={props.myTeamAdmin()}
                  onAccessGranted={props.relayMentionGrant}
                  onTeamAccessGranted={props.relayTeamMentionGrant}
                  myId={props.me()?.id ?? null}
                  myAvatar={props.me()?.avatar_url ?? null}
                  teams={props.detail().teams}
                  myName={props.me()?.display_name ?? props.me()?.email?.split('@')[0] ?? 'You'}
                  onClose={() => {
                    props.setOpenCardId(null);
                    props.setHover(null);
                  }}
                  onResolve={(cardIdNow, resolved) => props.toggleResolve(cardIdNow, resolved)}
                  onMark={props.markCard}
                  lists={props.view().lists}
                  onMove={(cardIdNow, listId) => {
                    // Out of the card, a move lands at the end of the list (W6).
                    const end = props.view().cards.filter((c) => c.list_id === listId).length;
                    props.moveCard(cardIdNow, listId, end);
                  }}
                  onUpdate={(cardId, patch, clientOp) => props.updateCard(cardId, patch, clientOp)}
                  onPostComment={props.postComment}
                  onCommentFail={props.commentFailed}
                  onCommentArrived={props.commentBus.on}
                  onOpenCardRef={(num) => {
                    const target = props.view().cards.find((c) => c.number === num);
                    if (target) props.openCard(target.id, target.client_op);
                  }}
                  onHover={props.setHover}
                  onOpenCrossCard={(cardId, anchor) => {
                    const target = props.crossCards().find((c) => c.id === cardId);
                    props.setHover(null);
                    // Land on the citing comment / description event when the
                    // chip carried its anchor (board backlinks).
                    const extra = anchor?.commentId
                      ? `&comment=${anchor.commentId}`
                      : anchor?.event
                        ? `&event=${anchor.event}`
                        : '';
                    if (target) props.navigate(`/b/${target.board_id}?card=${target.id}${extra}`);
                  }}
                  onOpenTag={(tagId) => {
                    props.setHover(null);
                    const wsId = props.view().board.workspace_id;
                    if (wsId) props.navigate(`/w/${wsId}/tags/${tagId}`);
                  }}
                />
              </Loading>
            </PanelBoundary>
          )}
        </Show>
      </aside>
    </Show>
  );
}
