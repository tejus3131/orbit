// Extracted from BoardChat (card #137): the rendered rich text — the
// markdown context (resolvable entities for chips) and the chip
// interactions (click routes, hover raises the detail card). A pure
// move, no behaviour change.
import { useNavigate } from '@solidjs/router';

import { useEntities } from '../../../lib/entity-store';
import type { BoardChatProps } from './types';

export function createChatChips(props: BoardChatProps) {
  // The name-bearing vocabularies resolve from the entity store (#136,
  // ui-data rules 1–2): reading the names inside the context is what
  // tracks the store write, so a teammate's member/team/tag rename
  // re-renders the rendered bodies in one frame, zero refetches. The id
  // lists (cards, crossCards) still ride the props — board slices, not
  // name copies.
  const entities = useEntities();
  const markdownContext = () => ({
    members: entities.membersOfWorkspace(props.workspaceId),
    // Boards the viewer can reach: board chips resolve current names and
    // render locked when the viewer can't see the board (backlinks must
    // not name boards a reader has no access to).
    boards: props.workspaceBoards ?? [],
    teams: entities.teamsOfWorkspace(props.workspaceId),
    // Tag chips render the tag's current name — renames update the chat live.
    tags: entities.tagsOfWorkspace(props.workspaceId),
    // # citations in board chat resolve across the org (same maps the
    // card drawer uses); chips read "Board › Card title". The titles
    // resolve from the entity store (#134, ui-data rules 1–2) — reading
    // them here is what tracks the store write, so a card rename
    // re-renders the rendered bodies in one frame, zero refetches. The
    // id/number lists still ride the props; the slice row is the fallback
    // for a card the store hasn't ingested yet (the same shape the
    // drawer's cardById reads use).
    cardNumbers: [
      ...props.cards.map((c) => c.number).filter((number): number is number => number !== null),
      ...props.crossCards
        .map((c) => c.number)
        .filter((number): number is number => number !== null),
    ],
    cardRefs: new Map<number, { title: string | null; board: string }>(
      [
        ...props.cards.map((c) => [
          c.number,
          { title: entities.cardById(c.id)?.title ?? c.title, board: props.boardName },
        ]),
        ...props.crossCards.map((c) => [
          c.number,
          { title: entities.cardById(c.id)?.title ?? c.title, board: c.board_name },
        ]),
      ].filter(([num]) => num !== null) as [number, { title: string | null; board: string }][],
    ),
    accessibleCardIds: new Set<string>([
      ...props.cards.map((c) => c.id),
      ...props.crossCards.map((c) => c.id),
    ]),
    crossCards: new Map(
      props.crossCards.map((c) => [
        c.id,
        { title: entities.cardById(c.id)?.title ?? c.title, board: c.board_name },
      ]),
    ),
  });

  const navigate = useNavigate();
  /** Team chips in messages route to the team page; # citations open the
   *  card (this board) or its board (cross-board). */
  const onBodyClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const user = target?.closest?.('[data-user-id]');
    if (user) {
      event.preventDefault();
      navigate(`/u/${user.getAttribute('data-user-id') ?? ''}`);
      return;
    }
    const chip = target?.closest?.('[data-team-id]');
    if (chip && props.workspaceId) {
      event.preventDefault();
      navigate(`/w/${props.workspaceId}/t/${chip.getAttribute('data-team-id') ?? ''}`);
      return;
    }
    const tag = target?.closest?.('[data-tag-id]');
    if (tag && props.workspaceId) {
      event.preventDefault();
      navigate(`/w/${props.workspaceId}/tags/${tag.getAttribute('data-tag-id') ?? ''}`);
      return;
    }
    const ref = target?.closest?.('[data-card-ref]');
    if (ref) {
      event.preventDefault();
      props.onOpenCardRef(Number(ref.getAttribute('data-card-ref')));
      return;
    }
    const cross = target?.closest?.('[data-card-id]');
    if (cross) {
      event.preventDefault();
      // Backlink anchors ride on the chip: open the citing comment /
      // description event, not just the card.
      props.onOpenCrossCard(cross.getAttribute('data-card-id') ?? '', {
        commentId: cross.getAttribute('data-comment-id') ?? undefined,
        event: cross.getAttribute('data-event') ?? undefined,
      });
      return;
    }
    const board = target?.closest?.('[data-board-id]');
    if (board) {
      event.preventDefault();
      // A backlink chip carries the citing message: land ON it, not just
      // on the board.
      const anchor = board.getAttribute('data-message-id');
      navigate(`/b/${board.getAttribute('data-board-id') ?? ''}${anchor ? `?chat=${anchor}` : ''}`);
    }
  };

  /** Hovering a team chip raises its profile card; leaving chips clears. */
  const onChipHover = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const chip = target?.closest?.('[data-team-id]');
    if (chip) {
      const rect = chip.getBoundingClientRect();
      props.onHover({
        kind: 'team',
        id: chip.getAttribute('data-team-id') ?? '',
        rect,
      });
    } else if (target?.closest?.('[data-user-id]')) {
      const userChip = target!.closest('[data-user-id]') as HTMLElement | null;
      if (userChip) {
        props.onHover({
          kind: 'user',
          id: userChip.getAttribute('data-user-id') ?? '',
          rect: userChip.getBoundingClientRect(),
        });
      }
    } else {
      props.onHover(null);
    }
  };

  return { markdownContext, onBodyClick, onChipHover };
}
