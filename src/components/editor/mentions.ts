// What the @ and # menus offer, and what a chip is called right now.
import { type ReferenceKind } from '../../lib/reference-kinds';
import type { EntityStore } from '../../lib/entity-store';
import type { TextBoxProps } from './types';
import type { Trigger } from './view';

export type Option = { key: string; label: string; hint?: string; href: string; name: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function createNames(props: TextBoxProps, entities: EntityStore) {
  const tags = () =>
    props.workspaceId ? entities.tagsOfWorkspace(props.workspaceId) : (props.workspaceTags ?? []);
  const titled = (board: string, card: { title: string; number: number | null }) =>
    card.title ? `${board} › ${card.title}` : `${board} #${card.number}`;

  /** A text keeps the name it was written with; the box and the sent message
   *  show the one of today. Null when nobody here knows it. */
  const nameNow = (kind: ReferenceKind, id: string): string | null => {
    switch (kind) {
      case 'team': {
        const name =
          props.members.find((member) => member.person_id === id)?.display_name ??
          props.teams.find((team) => team.id === id)?.name;
        return name ? `@${name}` : null;
      }
      case 'all':
        return '@All';
      case 'tag': {
        const tag = tags().find((one) => one.id === id);
        return tag ? `#${tag.name}` : null;
      }
      case 'board':
        return (
          (props.board?.id === id ? props.board : undefined)?.name ??
          props.workspaceBoards?.find((board) => board.id === id)?.name ??
          null
        );
      case 'card':
      case 'cite': {
        const is = (card: { id: string; number: number | null }) =>
          kind === 'card' ? card.id === id : card.number === Number(id);
        const here = props.cards.find(is);
        if (here) return titled(props.boardName ?? 'Board', here);
        const there = props.crossCards.find(is);
        return there ? titled(there.board_name, there) : null;
      }
      default:
        return null;
    }
  };

  const isCard = (number: number) =>
    props.cards.some((card) => card.number === number) ||
    props.crossCards.some((card) => card.number === number);

  const options = (trigger: Trigger | null): Option[] => {
    if (!trigger) return [];
    const q = trigger.query.toLowerCase();
    if (trigger.kind === 'at') {
      const people = props.members
        .filter((member) =>
          `${member.display_name ?? ''} ${member.email ?? ''}`.toLowerCase().includes(q),
        )
        .slice(0, 6)
        .map((member) => {
          const name = member.display_name ?? member.email ?? 'member';
          return {
            key: member.person_id,
            label: name,
            hint: member.email ?? undefined,
            href: `team:${member.person_id}`,
            name,
          };
        });
      // Everyone who can see this board, as loud as a direct mention.
      const all =
        props.members.length > 0 && 'all'.includes(q)
          ? [
              {
                key: 'all:everyone',
                label: 'All',
                hint: `notifies everyone with access (${props.members.length})`,
                href: 'all:everyone',
                name: 'All',
              },
            ]
          : [];
      const teams = props.teams
        .filter((team) => !q || team.name.toLowerCase().includes(q))
        .slice(0, 3)
        .map((team) => ({
          key: `team:${team.id}`,
          label: `${team.name} · team`,
          hint: `notifies ${team.members.length} member${team.members.length === 1 ? '' : 's'}`,
          href: `team:${team.id}`,
          name: team.name,
        }));
      return [...all, ...people, ...teams];
    }

    const matches = (card: { title: string; number: number | null }) =>
      !q || String(card.number) === trigger.query || card.title.toLowerCase().includes(q);
    const current = props.cards
      .filter((card) => card.number !== null && matches(card))
      .slice(0, 4)
      .map((card) => ({
        key: `c:${card.id}`,
        label: `#${card.number}`,
        hint: card.title,
        href: `cite:${card.number}`,
        name: '',
      }));
    const vocabulary = tags()
      .filter((tag) => !q || tag.name.includes(q))
      .slice(0, 3)
      .map((tag) => ({
        key: `t:${tag.id}`,
        label: `#${tag.name}`,
        hint: 'tag — links to search',
        href: `tag:${tag.id}`,
        name: tag.name,
      }));
    const boards = (list: { id: string; name: string }[], prefix: string, hint: string): Option[] =>
      list
        .filter((board) => UUID.test(board.id) && (!q || board.name.toLowerCase().includes(q)))
        .slice(0, 3)
        .map((board) => ({
          key: `${prefix}:${board.id}`,
          label: `${board.name} · board`,
          hint,
          href: `board:${board.id}`,
          name: board.name,
        }));
    const cross = props.crossCards
      .filter(
        (card) =>
          card.board_id !== props.cards[0]?.board_id &&
          (matches(card) || card.board_name.toLowerCase().includes(q)),
      )
      .slice(0, 5)
      .map((card) => ({
        key: `x:${card.id}`,
        label: `${card.board_name} #${card.number}`,
        hint: card.title,
        href: `card:${card.id}`,
        name: titled(card.board_name, card),
      }));
    // A board named here gets a line in its own chat that says so.
    return [
      ...current,
      ...vocabulary,
      ...boards(props.board ? [props.board] : [], 'b', 'reference this board'),
      ...cross,
      ...boards(
        (props.workspaceBoards ?? []).filter((board) => board.id !== props.board?.id),
        'bb',
        'cite this board',
      ),
    ];
  };

  return { nameNow, isCard, options };
}
