// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { Show, onCleanup } from 'solid-js';

import type { CardView, ListRow } from '../../lib/boards';
import { askFirst } from '../../lib/confirm';
import { retireQuestion } from '../../lib/questions';
import { useOffline } from '../../lib/use-offline';
import type { Member, WorkspaceDetail } from '../../lib/workspaces';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { SectionTitle } from '../ui/SectionTitle';
import { AgentNotes } from './AgentNotes';
import { BoardAccess, type Access } from './settings/BoardAccess';
import { BoardDetails } from './settings/BoardDetails';
import { FinishedCards } from './settings/FinishedCards';

/**
 * Board settings drawer — the board's own management surface:
 *  * name + description (editors)
 *  * per-member access to THIS board (workspace admins): none / view /
 *    write. Grants flip the affected viewer's page instantly (relay) and
 *    are confirmed by the echo — the same pattern as every other op.
 *  * the mention-access (delegation) switch: workspace admins only —
 *    members get a read-only status line (#115).
 *  * delete (board owner or workspace owner/admin).
 * Members with the plain role start at "no access" and are granted per
 * board; owners/admins and the board owner always hold write (their
 * selector renders as a fixed badge, mirroring user_board_access()).
 */
export function BoardSettings(props: {
  boardId: string;
  board: { name: string; description: string };
  canEdit: boolean;
  isWsAdmin: boolean;
  canRetire: boolean;
  /** May editors grant board access themselves (the mention flow)? */
  accessDelegation: boolean;
  onToggleDelegation: (on: boolean) => void;
  detail: WorkspaceDetail;
  meId: string | null;
  error: string | null;
  /** Surface a failed server write in the drawer's error strip. */
  onError: (message: string) => void;
  /** A team's access changed — mirror on the workspace relay. */
  onTeamAccessChanged: (teamId: string, access: Access) => void;
  onRename: (name: string) => void;
  onDescribe: (description: string) => void;
  onEffectiveAccess: (member: Member) => Access;
  onIsGrantable: (member: Member) => boolean;
  onChangeAccess: (userId: string, access: Access) => void;
  /** Retires the board (#268) — reversible from workspace settings. */
  onRetire: () => Promise<void>;
  onClose: () => void;
  /** Every card on the board (resolved too) — the retire section's
   *  stakes: everything stays. */
  cardCount: number;
  /** The board's finished (hidden) cards (0059). */
  resolvedCards: CardView[];
  /** List names for the resolved rows (the frozen list each came from). */
  lists: ListRow[];
  /** Bring a resolved card back (the RPC heals position + logs it). */
  onUnresolve: (cardId: string) => void;
}) {
  // #255 — access, delegation, team access and retire are server ops;
  // offline they disable with the why. Name and description follow
  // `canEdit`, which is false offline (ADR-0026).
  const offline = useOffline();
  // Retiring needs the open cards resolved first (#268); the count comes
  // from the same view the finished cards read.
  const openCards = () => props.cardCount - props.resolvedCards.length;

  // Escape closes (same affordance as the card drawer).
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) props.onClose();
  };
  document.addEventListener('keydown', onKey);
  onCleanup(() => document.removeEventListener('keydown', onKey));

  return (
    <div
      data-scroll-area="settings"
      class="flex min-h-0 flex-1 flex-col gap-orb-5 overflow-y-auto p-orb-4"
    >
      <Show when={props.error}>
        {(error) => (
          <p
            role="alert"
            class="rounded-orb-sm bg-orb-danger-tint p-orb-2 text-orb-sm text-orb-text"
          >
            {error()}
          </p>
        )}
      </Show>

      <BoardDetails
        board={props.board}
        canEdit={props.canEdit}
        onRename={props.onRename}
        onDescribe={props.onDescribe}
      />
      <AgentNotes subject={{ board_id: props.boardId }} canEdit={props.canEdit} />
      <BoardAccess
        boardId={props.boardId}
        boardName={props.board.name}
        isWsAdmin={props.isWsAdmin}
        accessDelegation={props.accessDelegation}
        onToggleDelegation={props.onToggleDelegation}
        detail={props.detail}
        meId={props.meId}
        onError={props.onError}
        onTeamAccessChanged={props.onTeamAccessChanged}
        onEffectiveAccess={props.onEffectiveAccess}
        onIsGrantable={props.onIsGrantable}
        onChangeAccess={props.onChangeAccess}
      />
      <FinishedCards
        boardId={props.boardId}
        cards={props.resolvedCards}
        lists={props.lists}
        canEdit={props.canEdit}
        onReopen={props.onUnresolve}
      />

      {/* ── retire (#268) ─────────────────────────────────────────────── */}
      <Show when={props.canRetire}>
        <section>
          <SectionTitle actions={<OfflineNote />}>Retire this board</SectionTitle>
          <p class="text-orb-sm text-orb-text-2">
            It leaves the dashboard, the pickers and search, and nobody can change it. Its cards,
            chat and history stay, and it can be revived from the workspace settings.
          </p>
          <Show
            when={openCards() > 0}
            fallback={
              <div class="mt-orb-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={offline()}
                  onClick={() => askFirst(retireQuestion(props.board.name, () => props.onRetire()))}
                >
                  Retire this board…
                </Button>
              </div>
            }
          >
            <p class="mt-orb-2 text-orb-sm text-orb-text">
              Finish the {openCards()} open card{openCards() === 1 ? '' : 's'} first — a board
              retires only when none of its cards is still open.
            </p>
          </Show>
        </section>
      </Show>
    </div>
  );
}
