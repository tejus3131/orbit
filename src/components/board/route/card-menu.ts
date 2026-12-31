// What a right-click on a card offers: what the open card can do, without
// opening it. Only a shortcut; everything here is also on the open card.
import type { CardView, ListRow } from '../../../lib/boards';
import { boardPath } from '../../../lib/nav/addresses';
import { copyShareLink } from '../../../lib/nav/share-link';
import type { Member } from '../../../lib/workspaces';
import { PRIORITIES } from '../../PriorityPill';
import { openTab, type PointerItem } from '../../ui/pointer-menu';

export function cardMenu(options: {
  /** As it is now: the menu stays open while people are chosen. */
  card: () => CardView | undefined;
  boardId: string;
  workspaceId: string | null;
  lists: () => readonly ListRow[];
  members: () => readonly Member[];
  /** Not for someone who only views, or while the card is still being made. */
  canEdit: boolean;
  open: () => void;
  move: (listId: string) => void;
  update: (patch: { assignees?: string[]; priority?: string | null }) => void;
  finish: () => void;
}): PointerItem[] {
  const card = options.card();
  if (!card) return [];
  const path = boardPath(options.boardId, options.workspaceId);
  const address = `?card=${card.id}`;
  const items: PointerItem[] = [
    { label: 'Open', onSelect: options.open },
    { label: 'Open in a new tab', onSelect: () => openTab(path + address) },
    { label: 'Copy link', onSelect: () => void copyShareLink(path, address) },
  ];
  if (!options.canEdit) return items;
  const chosen = card.assignees;
  items.push(
    {
      label: 'Move to',
      items: () =>
        options.lists().map((list) => ({
          label: list.name,
          checked: list.id === card.list_id,
          onSelect: () => {
            if (list.id !== card.list_id) options.move(list.id);
          },
        })),
    },
    {
      label: 'Assign',
      items: () =>
        options.members().map((member) => ({
          label: member.display_name ?? member.email ?? 'member',
          checked: chosen.includes(member.person_id),
          keepOpen: true,
          onSelect: () =>
            options.update({
              assignees: chosen.includes(member.person_id)
                ? chosen.filter((id) => id !== member.person_id)
                : [...chosen, member.person_id],
            }),
        })),
    },
    {
      label: 'Priority',
      items: () =>
        [null, ...PRIORITIES].map((priority) => ({
          label: priority ? priority[0]!.toUpperCase() + priority.slice(1) : 'None',
          checked: priority === (card.priority ?? null),
          onSelect: () => options.update({ priority }),
        })),
    },
    { label: 'Finish card', onSelect: options.finish },
  );
  return items;
}
