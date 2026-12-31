// Extracted from the board route (card #137): the right-side board panel —
// the resizable aside beside the work, and the chat + settings tabs
// (BoardChat and BoardSettings wiring). A panel is its own module so the
// route stays a wiring file (L5 rule 6); the JSX is the route's, verbatim
// — every read still happens through the same accessors.
import { Show } from 'solid-js';

import { BoardChat, BoardSettings, ChatPrefMenu } from './lazy-panels';
import { IconButton } from '../../ui/Button';
import { Tabs } from '../../ui/Tabs';
import { PanelBoundary } from '../../PanelBoundary';
import type { CardView } from '../../../lib/boards';
import { NeedsYouPanel } from '../NeedsYouPanel';
import type { BoardActions } from './create-board-actions';
import type { BoardOps } from './create-board-ops';
import type { BoardSync } from './create-board-sync';
import type { BoardTab, BoardUi } from './create-board-ui';

export function SidePanel(props: {
  boardId: string;
  panel: BoardUi['panel'];
  setPanel: BoardUi['setPanel'];
  switchPanel: BoardUi['switchPanel'];
  panelStyle: BoardUi['panelStyle'];
  panelWidth: BoardUi['panelWidth'];
  view: BoardSync['view'];
  detail: BoardActions['detail'];
  me: BoardSync['me'];
  crossCards: BoardUi['crossCards'];
  workspaceBoards: BoardUi['workspaceBoards'];
  chatAnchor: BoardUi['chatAnchor'];
  canEdit: BoardOps['canEdit'];
  isWsAdmin: BoardActions['isWsAdmin'];
  canRetireBoard: BoardActions['canRetireBoard'];
  myWsRole: BoardActions['myWsRole'];
  myTeamAdmin: BoardActions['myTeamAdminOnBoard'];
  relayMentionGrant: BoardActions['relayMentionGrant'];
  relayTeamMentionGrant: BoardActions['relayTeamMentionGrant'];
  setHover: BoardUi['setHover'];
  openCard: BoardUi['openCard'];
  navigate: BoardSync['navigate'];
  toggleDelegation: BoardOps['toggleDelegation'];
  settingsError: BoardActions['settingsError'];
  setSettingsError: BoardActions['setSettingsError'];
  relayTeamAccess: BoardActions['relayTeamAccess'];
  renameBoard: BoardOps['renameBoard'];
  describeBoard: BoardOps['describeBoard'];
  effectiveAccess: BoardActions['effectiveAccess'];
  isGrantable: BoardActions['isGrantable'];
  changeAccess: BoardActions['changeAccess'];
  retireBoard: BoardActions['retireBoard'];
  toggleResolve: BoardOps['toggleResolve'];
  markCard: BoardOps['markCard'];
  waiting: () => CardView[];
}) {
  const tabs = () => [
    ...(props.waiting().length > 0 || props.panel() === 'needs'
      ? [{ id: 'needs', label: 'Needs you', count: props.waiting().length }]
      : []),
    { id: 'chat', label: 'Chat' },
    { id: 'settings', label: 'Settings' },
  ];
  return (
    <Show when={props.panel() && props.view().board.id}>
      <aside
        class="orb-panel flex flex-col border-l border-orb-line bg-orb-surface"
        style={props.panelStyle()}
      >
        <div
          class={`absolute -left-1 top-0 z-10 hidden h-full w-2 cursor-col-resize md:block ${props.panelWidth.dragging() ? 'bg-orb-line-2' : 'hover:bg-orb-line'}`}
          title="Drag to resize"
          onMouseDown={props.panelWidth.startDrag}
        />
        <Tabs
          label="Board panel"
          fill
          tabs={tabs()}
          value={props.panel()!}
          onChange={(id) => props.switchPanel(id as BoardTab)}
          actions={
            <>
              <Show when={props.panel() === 'chat'}>
                <ChatPrefMenu scopeType="board" scopeId={props.boardId} />
              </Show>
              <IconButton
                icon="x"
                label="Close"
                title="Close"
                size="sm"
                onClick={() => props.switchPanel(null)}
              />
            </>
          }
        >
          <Show when={props.panel() === 'needs'}>
            <PanelBoundary name="needs-you" route="board">
              <NeedsYouPanel
                cards={props.waiting()}
                lists={props.view().lists}
                canEdit={props.canEdit()}
                onOpen={props.openCard}
                onMark={props.markCard}
              />
            </PanelBoundary>
          </Show>
          <Show when={props.panel() === 'chat'}>
            <PanelBoundary name="chat" route="board">
              <BoardChat
                boardId={props.boardId}
                workspaceId={props.view().board.workspace_id ?? ''}
                members={props.detail().members}
                teams={props.detail().teams}
                cards={props.view().cards}
                crossCards={props.crossCards()}
                workspaceBoards={props.workspaceBoards()}
                workspaceTags={props.detail().tags}
                boardName={props.view().board.name}
                canEdit={props.canEdit()}
                myId={props.me()?.id ?? null}
                myAvatar={props.me()?.avatar_url ?? null}
                myName={props.me()?.display_name ?? props.me()?.email?.split('@')[0] ?? 'You'}
                accessDelegation={props.view().board.access_delegation}
                isWsAdmin={props.isWsAdmin()}
                myWsRole={props.myWsRole()}
                myTeamAdmin={props.myTeamAdmin()}
                onAccessGranted={props.relayMentionGrant}
                onTeamAccessGranted={props.relayTeamMentionGrant}
                onHover={props.setHover}
                onOpenCardRef={(num) => {
                  const target = props.view().cards.find((c) => c.number === num);
                  if (target) props.openCard(target.id, target.client_op);
                }}
                onOpenCrossCard={(cardId, anchor) => {
                  const target = props.crossCards().find((c) => c.id === cardId);
                  // Land on the citing comment / description event when the
                  // chip carried its anchor (board backlinks).
                  const extra = anchor?.commentId
                    ? `&comment=${anchor.commentId}`
                    : anchor?.event
                      ? `&event=${anchor.event}`
                      : '';
                  if (target) props.navigate(`/b/${target.board_id}?card=${target.id}${extra}`);
                }}
                anchorMessageId={props.chatAnchor}
              />
            </PanelBoundary>
          </Show>
          <Show when={props.panel() === 'settings'}>
            <PanelBoundary name="settings" route="board">
              <BoardSettings
                boardId={props.boardId}
                board={props.view().board}
                canEdit={props.canEdit()}
                isWsAdmin={props.isWsAdmin()}
                canRetire={props.canRetireBoard()}
                accessDelegation={props.view().board.access_delegation}
                onToggleDelegation={props.toggleDelegation}
                detail={props.detail()}
                meId={props.me()?.id ?? null}
                error={props.settingsError()}
                onError={props.setSettingsError}
                onTeamAccessChanged={props.relayTeamAccess}
                onRename={props.renameBoard}
                onDescribe={props.describeBoard}
                onEffectiveAccess={props.effectiveAccess}
                onIsGrantable={props.isGrantable}
                onChangeAccess={props.changeAccess}
                onRetire={() => props.retireBoard()}
                onClose={() => props.setPanel(null)}
                cardCount={props.view().cards.length}
                resolvedCards={props.view().cards.filter((c) => c.resolved_at)}
                lists={props.view().lists}
                onUnresolve={(cardId) => props.toggleResolve(cardId, false)}
              />
            </PanelBoundary>
          </Show>
        </Tabs>
      </aside>
    </Show>
  );
}
