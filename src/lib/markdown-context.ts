// What counts as real in the Markdown of a board: people, teams, tags, boards
// and cards that mentions and citations can point to.
import type { CardView, CrossCard } from './boards';
import { useEntities } from './entity-store';
import type { MarkdownContext } from './markdown';
import { namedAddress } from './orbit-links';

/** The names come from the entity store at render time (#134, #136, ui-data
 *  rules 1–2): reading them inside the returned function is what tracks a
 *  rename, so every rendered text follows it without a refetch. The lists of
 *  cards are what this viewer can see; anything else renders as private. */
export function createMarkdownContext(props: {
  workspaceId?: string;
  workspaceBoards?: { id: string; name: string }[];
  boardName?: string;
  cards: CardView[];
  crossCards: CrossCard[];
}): () => MarkdownContext {
  const entities = useEntities();
  const title = (card: { id: string; title: string }) =>
    entities.cardById(card.id)?.title ?? card.title;
  return () => {
    const workspaceId = props.workspaceId ?? '';
    // Numbers are unique in a workspace, so both lists can share one map.
    // Citations name the board, so that nobody takes them for a #tag.
    const numbered = [
      ...props.cards.map((c) => [c.number, { title: title(c), board: props.boardName ?? 'Board' }]),
      ...props.crossCards.map((c) => [c.number, { title: title(c), board: c.board_name }]),
    ].filter(([number]) => number !== null) as [number, { title: string | null; board: string }][];
    return {
      members: entities.membersOfWorkspace(workspaceId),
      boards: props.workspaceBoards ?? [],
      teams: entities.teamsOfWorkspace(workspaceId),
      tags: entities.tagsOfWorkspace(workspaceId),
      cardNumbers: numbered.map(([number]) => number),
      cardRefs: new Map(numbered),
      nameOf: namedAddress,
      accessibleCardIds: new Set([...props.cards, ...props.crossCards].map((c) => c.id)),
      crossCards: new Map(
        [
          ...props.cards.map((c) => ({ ...c, board_name: props.boardName ?? 'Board' })),
          ...props.crossCards,
        ].map((c) => [c.id, { title: title(c), board: c.board_name }]),
      ),
    };
  };
}
