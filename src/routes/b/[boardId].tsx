// The board page (card #137): a wiring route (L5 rule 6) — the engines,
// relays, op plumbing, drag machinery and chat dot live in helper
// modules under components/board/route/, and the header, columns, card
// drawer and side panel are components there. This file composes them;
// it owns nothing but the wiring (and the page shell: title, the 403
// face, the hover card and the failure toasts).
import { Title } from '@solidjs/meta';
import type { RouteProps } from '@solidjs/router';
import { Show, createEffect, createSignal, onSettled } from 'solid-js';

import { requestSelfBoardAccess } from '../../lib/access';
import { brand } from '../../lib/brand';
import { cacheGet } from '../../lib/cache';
import type { BoardSnapshot } from '../../lib/boards';
import { useOffline } from '../../lib/use-offline';
import { showOfflineToast } from '../../components/OfflineToast';
import {
  DetailHoverCard,
  FailureToasts,
  prefetchBoardPanels,
  SidePanel,
} from '../../components/board/route/lazy-panels';
import { StatusPage } from '../../components/StatusPage';
import { BoardColumns } from '../../components/board/route/BoardColumns';
import { BoardHeader } from '../../components/board/route/BoardHeader';
import { CardDrawerLayer } from '../../components/board/route/CardDrawerLayer';
import { createBoardActions } from '../../components/board/route/create-board-actions';
import { createBoardOps } from '../../components/board/route/create-board-ops';
import { createBoardSync } from '../../components/board/route/create-board-sync';
import { createBoardUi } from '../../components/board/route/create-board-ui';
import { createWorkspaceSync } from '../../components/board/route/create-workspace-sync';

export default function Board(props: RouteProps<'/b/:boardId'>) {
  // The offline open gate (card #255): a board with no cached snapshot
  // cannot load offline — the engine would sit parked on its empty seed
  // painting a nameless, columnless board (the broken look this card
  // exists to prevent). Say it instead: a calm page with the why and a
  // way back, plus the quiet toast. Reactive — the moment connectivity
  // returns, the real page mounts and loads normally.
  const offline = useOffline();
  // The cache read is async (IndexedDB, ~1ms), so the gate can't ask it
  // synchronously. `seeded` holds the last verdict for this board —
  // read at mount and on every id change (optimistic in between: a
  // cached offline open never flashes the gate) — and set true by the
  // live engine the moment it paints, because a board that loaded
  // live is saved on this device no matter what the mount-time read
  // said (its first yield also writes the cache, but that write is
  // fire-and-forget — the engine's own resolved flag is the race-free
  // half; re-reading the cache on the offline flip raced that write
  // and gated working boards).
  const [seeded, setSeeded] = createSignal(true);
  createEffect(
    () => props.params.boardId,
    (boardId) => {
      setSeeded(true);
      void cacheGet<BoardSnapshot>(`board:${boardId}`).then((snapshot) =>
        setSeeded(snapshot !== null),
      );
    },
  );
  const blocked = () => offline() && !seeded();
  createEffect(
    () => blocked(),
    (isBlocked, wasBlocked) => {
      if (isBlocked && !wasBlocked) showOfflineToast("You're offline — can't open this board");
    },
  );
  return (
    <Show
      when={!blocked()}
      fallback={
        <StatusPage
          variant="offline"
          // The preset title ("You're offline") stays: it is the one
          // sentence every offline surface shares (e2e holds it). The
          // message carries the board-specific why, and the secondary
          // is the way back.
          message="This board isn't saved on this device yet, so it can't open offline. Boards you've already opened keep working."
          secondary={{ label: 'Back to your boards', href: '/' }}
        />
      }
    >
      <BoardPage {...props} onSeeded={() => setSeeded(true)} />
    </Show>
  );
}

function BoardPage(props: RouteProps<'/b/:boardId'> & { onSeeded: () => void }) {
  // Called synchronously, in the order the route's body always created
  // them — every signal/effect/memo keeps its owner and creation order.
  const sync = createBoardSync(props);
  const ws = createWorkspaceSync(props, sync);
  const ui = createBoardUi(props, sync, ws);
  const ops = createBoardOps(props, sync);
  const actions = createBoardActions(props, sync, ws);

  // The engine painted a real snapshot: this board is on this device
  // now (memory and cache) — the offline gate (#255) must never block
  // it again, whatever the mount-time cache read happened to say. Keyed
  // on the id too: a board-to-board hop keeps this component instance,
  // and the gate's verdict is per board.
  createEffect(
    () => [props.params.boardId, sync.engine.resolved()] as const,
    ([, resolved]) => {
      if (resolved) props.onSeeded();
    },
  );

  // The panels' code warms on idle (card #138): the drawer, chat and
  // settings are lazy chunks — the board's first paint never waits on
  // them, and by the time a panel opens its chunk is local (perf rule
  // 12; idle-time, so it never competes with user-triggered fetches).
  onSettled(() => prefetchBoardPanels());

  return (
    <>
      <Title>
        {sync.view().board.name || 'Board'} - {brand.name}
      </Title>
      {/* The 403 face (card #119), with its "Request access" action
          (0109): the self-request op is SECURITY DEFINER precisely so
          this page's person — who cannot see the board row under RLS —
          can ask for it. The op replies identically whether the board
          is gone, the caller is outside its workspace or the request
          was recorded, so the button's "sent" state is all it can ever
          say. The page still updates on its own once an admin grants
          access (the snapshot flips denied). #123: the face also holds
          while an in-frame revocation verdict is optimistic — the
          open board SHOWS the 403 state on revoke instead of navigating
          away, and a wrong verdict (or a re-grant) returns the board
          live through the same channels. */}
      <Show
        when={!sync.view().denied && !actions.accessLost()}
        fallback={
          <StatusPage
            variant="403"
            onRequestAccess={async () => {
              await requestSelfBoardAccess(props.params.boardId);
            }}
          />
        }
      >
        {/* dvh, not vh (#236): the mobile browser's collapsing URL bar
            shrinks the visual viewport below 100vh, and the board's bottom
            edge must stay inside it — with vh the last sliver of the shell
            sat below the fold and the page grew a second scroll. The shell
            owns the page's one scroll; columns scroll inside it. */}
        <main class="flex h-[calc(100dvh-3rem)] flex-col overflow-hidden">
          <BoardHeader
            boardId={props.params.boardId}
            view={sync.view}
            engine={sync.engine}
            presence={sync.presence}
            failures={sync.failures}
            canEdit={ops.canEdit}
            panel={ui.panel}
            openPanel={ui.openPanel}
            chatUnread={ui.chatUnread}
            setChatUnread={ui.setChatUnread}
            renamingBoard={ui.renamingBoard}
            setRenamingBoard={ui.setRenamingBoard}
            renameBoard={ops.renameBoard}
          />

          <BoardColumns
            view={sync.view}
            detail={actions.detail}
            presence={sync.presence}
            engine={sync.engine}
            canEdit={ops.canEdit}
            addCard={ops.addCard}
            addList={ops.addList}
            moveCard={ops.moveCard}
            removeList={ops.removeList}
            renameList={ops.renameList}
            toggleResolve={ops.toggleResolve}
            openCard={ui.openCard}
            dragging={ui.dragging}
            dropHint={ui.dropHint}
            dragHeight={ui.dragHeight}
            setDropHint={ui.setDropHint}
            addingIn={ui.addingIn}
            setAddingIn={ui.setAddingIn}
            collapsedLists={ui.collapsedLists}
            toggleListCollapse={ui.toggleListCollapse}
            onDragStart={ui.onDragStart}
            onDragEnd={ui.onDragEnd}
            finishDrag={ui.finishDrag}
          />
        </main>
      </Show>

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
        updateCard={ops.updateCard}
        postComment={actions.postComment}
        commentFailed={actions.commentFailed}
        commentBus={sync.commentBus}
        navigate={sync.navigate}
        panelWidth={ui.panelWidth}
      />

      <DetailHoverCard
        hover={ui.hover()}
        members={actions.detail().members}
        cards={sync.view().cards}
        lists={sync.view().lists}
        crossCards={ui.crossCards()}
        workspaceBoards={ui.workspaceBoards()}
        workspaceTags={actions.detail().tags}
        teams={actions.detail().teams}
        onOpenCard={(cardId, clientOp) => {
          ui.setHover(null);
          ui.openCard(cardId, clientOp);
        }}
      />

      <SidePanel
        boardId={props.params.boardId}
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
      />

      {/* The failure toasts ride a lazy chunk (route-chunk budget) and
          mount only when a failed op exists — a failure-path surface,
          never the first paint; the idle prefetch has the chunk local
          long before any op can fail. */}
      <Show when={sync.engine.failed().length > 0}>
        <FailureToasts
          failures={sync.engine.failed()}
          kept={true}
          onRetry={sync.engine.retry}
          onDismiss={sync.engine.dismiss}
        />
      </Show>
    </>
  );
}
