// Extracted from the board route (card #137): the right-side board panel —
// the backdrop, the resizable aside, and the chat + settings tabs
// (BoardChat and BoardSettings wiring). A panel is its own module so the
// route stays a wiring file (L5 rule 6); the JSX is the route's, verbatim
// — every read still happens through the same accessors.
import { Show } from 'solid-js';

import { BoardChat } from '../BoardChat';
import { BoardSettings } from '../BoardSettings';
import { ChatPrefMenu } from '../ChatPrefMenu';
import { PanelBoundary } from '../../PanelBoundary';
import type { BoardActions } from './create-board-actions';
import type { BoardOps } from './create-board-ops';
import type { BoardSync } from './create-board-sync';
import type { BoardUi } from './create-board-ui';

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
  canDeleteBoard: BoardActions['canDeleteBoard'];
  myWsRole: BoardActions['myWsRole'];
  myTeamAdmin: BoardActions['myTeamAdminOnBoard'];
  relayMentionGrant: BoardActions['relayMentionGrant'];
  relayTeamMentionGrant: BoardActions['relayTeamMentionGrant'];
  setHover: BoardUi['setHover'];
  openCard: BoardUi['openCard'];
  navigate: BoardSync['navigate'];
  toggleDelegation: BoardOps['toggleDelegation'];
  deleting: BoardActions['deleting'];
  settingsError: BoardActions['settingsError'];
  setSettingsError: BoardActions['setSettingsError'];
  relayTeamAccess: BoardActions['relayTeamAccess'];
  renameBoard: BoardOps['renameBoard'];
  describeBoard: BoardOps['describeBoard'];
  effectiveAccess: BoardActions['effectiveAccess'];
  isGrantable: BoardActions['isGrantable'];
  changeAccess: BoardActions['changeAccess'];
  removeBoard: BoardActions['removeBoard'];
  toggleResolve: BoardOps['toggleResolve'];
}) {
  return (
    <Show when={props.panel() && props.view().board.id}>
      <div
        class="fixed inset-0 z-40 flex justify-end bg-neutral-950/20"
        onClick={() => props.switchPanel(null)}
      >
        <aside
          class="flex h-full w-full max-w-lg flex-col border-l border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-neutral-900"
          style={props.panelStyle()}
          onClick={(event) => event.stopPropagation()}
        >
          <div
            class={`absolute -left-1 top-0 z-10 hidden h-full w-2 cursor-col-resize md:block ${props.panelWidth.dragging() ? 'bg-indigo-500/40' : 'hover:bg-indigo-500/20'}`}
            title="Drag to resize"
            onMouseDown={props.panelWidth.startDrag}
          />
          <header class="flex shrink-0 items-center justify-between gap-2 border-b border-neutral-100 px-4 py-2.5 dark:border-neutral-800">
            <div class="flex rounded-lg border border-neutral-200 p-0.5 dark:border-neutral-700">
              <button
                type="button"
                class={`rounded-md px-3 py-1 text-xs font-semibold ${
                  props.panel() === 'chat'
                    ? 'bg-indigo-600 text-white'
                    : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
                onClick={() => props.switchPanel('chat')}
              >
                💬 Chat
              </button>
              <button
                type="button"
                class={`rounded-md px-3 py-1 text-xs font-semibold ${
                  props.panel() === 'settings'
                    ? 'bg-indigo-600 text-white'
                    : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
                onClick={() => props.switchPanel('settings')}
              >
                ⚙ Settings
              </button>
            </div>
            <div class="flex items-center gap-2 text-xs">
              <Show when={props.panel() === 'chat'}>
                <ChatPrefMenu scopeType="board" scopeId={props.boardId} />
              </Show>
              <button
                type="button"
                title="Close"
                class="rounded-md px-2 py-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                onClick={() => props.switchPanel(null)}
              >
                ×
              </button>
            </div>
          </header>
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
                canDelete={props.canDeleteBoard()}
                accessDelegation={props.view().board.access_delegation}
                onToggleDelegation={props.toggleDelegation}
                detail={props.detail()}
                meId={props.me()?.id ?? null}
                deleting={props.deleting()}
                error={props.settingsError()}
                onError={props.setSettingsError}
                onTeamAccessChanged={props.relayTeamAccess}
                onRename={props.renameBoard}
                onDescribe={props.describeBoard}
                onEffectiveAccess={props.effectiveAccess}
                onIsGrantable={props.isGrantable}
                onChangeAccess={props.changeAccess}
                onDelete={(purge) => void props.removeBoard(purge)}
                onClose={() => props.setPanel(null)}
                cardCount={props.view().cards.length}
                resolvedCards={props.view().cards.filter((c) => c.resolved_at)}
                lists={props.view().lists}
                onUnresolve={(cardId) => props.toggleResolve(cardId, false)}
              />
            </PanelBoundary>
          </Show>
        </aside>
      </div>
    </Show>
  );
}
