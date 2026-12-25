// What the board page adds to the app: its commands (palette and keys), and
// the trail of places visited that Home and the palette show.
import type { RouteProps } from '@solidjs/router';
import { createEffect, onSettled } from 'solid-js';

import { provideCommands, type Command } from '../../../lib/commands/registry';
import { boardPath } from '../../../lib/nav/addresses';
import { visit } from '../../../lib/nav/places';
import { showToast } from '../../../lib/toasts';
import { focusQuickAdd } from '../QuickAdd';
import type { BoardOps } from './create-board-ops';
import type { BoardSync } from './create-board-sync';
import type { BoardUi } from './create-board-ui';

export function createBoardCommands(
  props: RouteProps<'/w/:workspaceId/b/:boardId'>,
  sync: BoardSync,
  ui: BoardUi,
  ops: BoardOps,
) {
  const openCard = () => {
    const id = ui.openCardId() ? ui.openCardResolvedId() : null;
    return id ? sync.view().cards.find((card) => card.id === id) : undefined;
  };

  createEffect(
    () => {
      const name = sync.view().board.id === props.params.boardId ? sync.view().board.name : '';
      const card = openCard();
      return { boardId: props.params.boardId, name, card: card && { ...card } };
    },
    ({ boardId, name, card }) => {
      if (!name) return;
      const place = card
        ? {
            href: `${boardPath(boardId)}?card=${card.id}`,
            title: `${card.number ? `#${card.number} ` : ''}${card.title}`,
            context: name,
            boardId,
          }
        : { href: boardPath(boardId), title: name, context: '', boardId };
      void visit(place);
      return () => void visit(place, true);
    },
  );

  const copyLink = () =>
    void navigator.clipboard
      .writeText(window.location.href)
      .then(() => showToast({ message: 'Link copied' }))
      .catch(() => showToast({ message: 'Could not copy the link', tone: 'danger' }));

  onSettled(() =>
    provideCommands(() => {
      const commands: Command[] = [
        {
          id: 'board.chat',
          group: 'Do',
          title: 'Open board chat',
          run: () => ui.switchPanel('chat'),
        },
        {
          id: 'board.settings',
          group: 'Do',
          title: 'Board settings and sharing',
          run: () => ui.switchPanel('settings'),
        },
        { id: 'link.copy', group: 'Do', title: 'Copy link', run: copyLink },
      ];
      const firstList = sync.view().lists[0];
      if (firstList && ops.canEdit()) {
        commands.push({
          id: 'card.form',
          group: 'Create',
          title: 'New card with details',
          run: () => ui.setNewCard(props.params.boardId),
        });
        commands.push({
          id: 'card.new',
          group: 'Create',
          title: 'New card',
          keys: 'c',
          // The list the pointer or focus is in, else the first one.
          run: () => {
            const at = document.querySelector<HTMLElement>(
              '[data-column]:focus-within, [data-column]:hover',
            );
            const listId = at?.dataset.column ?? firstList.id;
            if (ui.collapsedLists().has(listId)) ui.toggleListCollapse(listId);
            if (!focusQuickAdd(listId)) ui.setAddingIn(listId);
          },
        });
      }
      const card = openCard();
      if (card && ops.canEdit()) {
        const done = !!card.resolved_at;
        commands.unshift({
          id: 'card.finish',
          group: 'Do',
          title: `${done ? 'Reopen' : 'Finish'} #${card.number ?? ''}`,
          run: () => ops.toggleResolve(card.id, !done),
        });
      }
      return commands;
    }),
  );
}
