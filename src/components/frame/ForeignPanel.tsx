// A panel from a board other than the one in the middle: it brings its own
// board-scoped source (shared by reference count on the one socket), and
// leaves the page behind it alone — no workspace switch, no navigating away.
import { useLocation, useNavigate, type RouteProps } from '@solidjs/router';
import { Loading, Show, onSettled } from 'solid-js';

import { closePanel } from '../../lib/nav/panel';
import { BoardPanels } from '../board/route/BoardPanels';
import { createBoardActions } from '../board/route/create-board-actions';
import { createBoardOps } from '../board/route/create-board-ops';
import { createBoardSync } from '../board/route/create-board-sync';
import { createBoardUi } from '../board/route/create-board-ui';
import { createWorkspaceSync } from '../board/route/create-workspace-sync';
import { prefetchBoardPanels } from '../board/route/lazy-panels';
import { PanelBoundary } from '../PanelBoundary';

function Surfaces(props: { boardId: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const route = {
    get params() {
      return { boardId: props.boardId };
    },
  } as unknown as RouteProps<'/w/:workspaceId/b/:boardId'>;
  const base = createBoardSync(route);
  const sync = {
    ...base,
    // Losing this board's access closes the panel, not the page.
    navigate: ((to: string, options?: object) =>
      to === '/home'
        ? closePanel(location.pathname, location.search, (href) => navigate(href))
        : navigate(to, options)) as typeof base.navigate,
  };
  const ws = createWorkspaceSync(route, sync, { follow: false });
  const ui = createBoardUi(route, sync, ws, { embedded: true });
  const ops = createBoardOps(route, sync);
  const actions = createBoardActions(route, sync, ws);
  onSettled(() => prefetchBoardPanels());
  return (
    <Show when={sync.view().board.id}>
      {/* No filters here, so a new card cannot be hidden by one. */}
      <BoardPanels
        boardId={props.boardId}
        sync={sync}
        ui={ui}
        ops={ops}
        actions={actions}
        onCardAdded={() => undefined}
      />
    </Show>
  );
}

export default function ForeignPanel(props: { boardId: string }) {
  return (
    <PanelBoundary name="card-drawer" route="board">
      <Loading fallback={null}>
        <Surfaces boardId={props.boardId} />
      </Loading>
    </PanelBoundary>
  );
}
