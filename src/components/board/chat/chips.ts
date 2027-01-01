// Extracted from BoardChat (card #137): the rendered rich text — the
// markdown context (resolvable entities for chips) and the chip
// clicks. A pure move, no behaviour change.
import { useNavigate } from '@solidjs/router';

import { createMarkdownContext } from '../../../lib/markdown-context';
import { openMessageChip } from '../message-chip';
import type { BoardChatProps } from './types';

type Props = Pick<
  BoardChatProps,
  'workspaceId' | 'workspaceBoards' | 'cards' | 'crossCards' | 'onOpenCardRef' | 'onOpenCrossCard'
> & { boardId?: string; channelId?: string; boardName?: string };

export function createChatChips(props: Props, land: (messageId: string) => void) {
  const markdownContext = createMarkdownContext(props);
  const navigate = useNavigate();
  /** Team chips in messages route to the team page; # citations open the
   *  card (this board) or its board (cross-board). */
  const onBodyClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const { boardId, channelId } = props;
    if (openMessageChip(event, { boardId, channelId, land, navigate })) return;
    const user = target?.closest?.('[data-user-id]');
    if (user) {
      event.preventDefault();
      navigate(`/u/${user.getAttribute('data-user-id') ?? ''}`);
      return;
    }
    const chip = target?.closest?.('[data-team-id]');
    if (chip && props.workspaceId) {
      event.preventDefault();
      navigate(`/t/${chip.getAttribute('data-team-id') ?? ''}`);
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

  return { markdownContext, onBodyClick };
}
