// A board's right-panel surfaces: the card, the chat and settings, and the
// hover card. The board page mounts them beside its columns; the frame mounts
// the same ones for a panel that belongs to another board (ADR-0036).
import { useLocation } from '@solidjs/router';
import { Show, createEffect, createSignal } from 'solid-js';

import { panelOf } from '../../../lib/nav/panel';
import { LazyPanel, PanelWaiting } from '../../LazyPanel';
import { IconButton } from '../../ui/Button';
import { EmptyState } from '../../ui/States';
import { CardDrawerLayer } from './CardDrawerLayer';
import type { BoardActions } from './create-board-actions';
import type { BoardOps } from './create-board-ops';
import type { BoardSync } from './create-board-sync';
import type { BoardUi } from './create-board-ui';
import { DetailHoverCard, NewCardDialog, SidePanel } from './lazy-panels';
import { createWaiting } from './waiting-cards';
import { showListEnd } from './reveal-column';

/** A card the loaded board never shows is said out loud, after a moment: a
 *  warm open paints the saved board first, which may not have it yet. */
const MISSING_AFTER_MS = 2500;

function MissingCard(props: { boardId: string; sync: BoardSync; ui: BoardUi }) {
  const location = useLocation();
  const [missing, setMissing] = createSignal(false);
  createEffect(
    () => {
      const panel = panelOf(location.pathname, location.search);
      return panel?.boardId === props.boardId && panel.card && !props.ui.openCardId()
        ? props.sync.engine.resolved()
        : false;
    },
    (waiting) => {
      setMissing(false);
      if (!waiting) return;
      const timer = setTimeout(() => setMissing(true), MISSING_AFTER_MS);
      return () => clearTimeout(timer);
    },
  );
  return (
    <Show when={missing()}>
      <aside class="orb-panel border-l border-orb-line bg-orb-surface" aria-label="Card">
        <span class="absolute top-orb-2 right-orb-2">
          <IconButton icon="x" label="Close" onClick={() => props.ui.setOpenCardId(null)} />
        </span>
        <EmptyState
          title="This card isn't here"
          body="It may have been removed, or you may no longer have access to it."
        />
      </aside>
    </Show>
  );
}

export function BoardPanels(props: {
  boardId: string;
  sync: BoardSync;
  ui: BoardUi;
  ops: BoardOps;
  actions: BoardActions;
  /** A card I add while filtered stays visible. */
  onCardAdded: (clientOp: string) => void;
}) {
  const { sync, ui, ops, actions } = props;
  const waiting = createWaiting(sync);
  return (
    <>
      <MissingCard boardId={props.boardId} sync={sync} ui={ui} />
      <CardDrawerLayer
        openCardId={ui.openCardId}
        setOpenCardId={ui.setOpenCardId}
        openCardOp={ui.openCardOp}
        openCardResolvedId={ui.openCardResolvedId}
        openCard={ui.openCard}
        view={sync.view}
        detail={actions.detail}
        crossCards={ui.crossCards}
        workspaceBoards={ui.workspaceBoards}
        canEdit={ops.canEdit}
        isWsAdmin={actions.isWsAdmin}
        myWsRole={actions.myWsRole}
        myTeamAdmin={actions.myTeamAdminOnBoard}
        relayMentionGrant={actions.relayMentionGrant}
        relayTeamMentionGrant={actions.relayTeamMentionGrant}
        me={sync.me}
        setHover={ui.setHover}
        toggleResolve={ops.toggleResolve}
        markCard={ops.markCard}
        moveCard={ops.moveCard}
        updateCard={ops.updateCard}
        postComment={actions.postComment}
        commentFailed={actions.commentFailed}
        commentBus={sync.commentBus}
        navigate={sync.navigate}
        panelWidth={ui.panelWidth}
      />

      <Show when={ui.newCard()?.boardId === props.boardId}>
        <LazyPanel
          name="new-card"
          route="board"
          what="the new card window"
          onFail={() => ui.setNewCard(null)}
        >
          <NewCardDialog
            board={{ id: props.boardId, name: sync.view().board.name }}
            workspaceId={sync.view().board.workspace_id ?? ''}
            lists={sync.view().lists}
            listId={ui.newCard()?.listId}
            cards={sync.view().cards}
            crossCards={ui.crossCards()}
            workspaceBoards={ui.workspaceBoards()}
            workspaceTags={actions.detail().tags}
            members={actions.detail().members}
            teams={actions.detail().teams}
            canEdit={ops.canEdit()}
            onAdd={(listId, title, extra) => {
              if (ui.collapsedLists().has(listId)) ui.toggleListCollapse(listId);
              const { clientOp } = ops.addCard(listId, title, extra);
              props.onCardAdded(clientOp);
              showListEnd(listId);
            }}
            onClose={() => ui.setNewCard(null)}
          />
        </LazyPanel>
      </Show>

      <LazyPanel name="hover-card" route="board">
        <DetailHoverCard
          hover={ui.hover()}
          cardRef={ui.hoverCardRef}
          boardId={props.boardId}
          workspaceId={sync.view().board.workspace_id}
          members={actions.detail().members}
          cards={sync.view().cards}
          lists={sync.view().lists}
          crossCards={ui.crossCards()}
          workspaceTags={actions.detail().tags}
          teams={actions.detail().teams}
          onOpenCard={ui.openCard}
          onClose={() => ui.setHover(null)}
        />
      </LazyPanel>

      <Show when={ui.panel()}>
        <LazyPanel
          name="side-panel"
          route="board"
          what="the panel"
          onFail={() => ui.setPanel(null)}
          waiting={
            <aside class="orb-panel border-l border-orb-line bg-orb-surface" aria-label="Loading">
              <PanelWaiting />
            </aside>
          }
        >
          <SidePanel
            boardId={props.boardId}
            panel={ui.panel}
            setPanel={ui.setPanel}
            switchPanel={ui.switchPanel}
            panelStyle={ui.panelStyle}
            panelWidth={ui.panelWidth}
            view={sync.view}
            detail={actions.detail}
            me={sync.me}
            crossCards={ui.crossCards}
            workspaceBoards={ui.workspaceBoards}
            chatAnchor={ui.chatAnchor}
            canEdit={ops.canEdit}
            isWsAdmin={actions.isWsAdmin}
            canRetireBoard={actions.canRetireBoard}
            myWsRole={actions.myWsRole}
            myTeamAdmin={actions.myTeamAdminOnBoard}
            relayMentionGrant={actions.relayMentionGrant}
            relayTeamMentionGrant={actions.relayTeamMentionGrant}
            setHover={ui.setHover}
            openCard={ui.openCard}
            navigate={sync.navigate}
            toggleDelegation={ops.toggleDelegation}
            deleting={actions.deleting}
            settingsError={actions.settingsError}
            setSettingsError={actions.setSettingsError}
            relayTeamAccess={actions.relayTeamAccess}
            renameBoard={ops.renameBoard}
            describeBoard={ops.describeBoard}
            effectiveAccess={actions.effectiveAccess}
            isGrantable={actions.isGrantable}
            changeAccess={actions.changeAccess}
            retireBoard={actions.retireBoard}
            toggleResolve={ops.toggleResolve}
            markCard={ops.markCard}
            waiting={waiting}
          />
        </LazyPanel>
      </Show>
    </>
  );
}
