// The commands and keys that work anywhere (journeys: Commands).
import { useLocation, useNavigate } from '@solidjs/router';
import { onSettled } from 'solid-js';

import { allCommands, provideCommands, type Command } from '../../lib/commands/registry';
import { createKeyMatcher } from '../../lib/commands/shortcuts';
import { markAllRead } from '../../lib/commands/account';
import { chooseTheme } from '../../lib/theme-choice';
import { ACCOUNT_SECTION_LABELS } from './account-sections';
import {
  ACCOUNT_SECTIONS,
  HOME,
  accountPath,
  boardPath,
  peoplePath,
  settingsPath,
  tagsPath,
  workspacePath,
} from '../../lib/nav/addresses';
import { carryPanel, closePanel, panelOf } from '../../lib/nav/panel';
import { places } from '../../lib/nav/places';
import { canShare, copyShareLink } from '../../lib/nav/share-link';
import type { Theme } from '../../lib/theme';
import { connectivity } from '../../lib/offline-state';
import { commandName, track } from '../../lib/telemetry';
import { undoLast } from '../../lib/toasts';
import type { MyWorkspace } from '../../lib/workspaces';
import { mayCreateBoard } from '../../lib/workspaces/rights';

export function createFrameCommands(frame: {
  workspaceId: () => string | null;
  workspaces: () => MyWorkspace[];
  openPalette: () => void;
  openShortcuts: () => void;
  toggleLeft: () => void;
  openYou: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const go = (href: string) => () => navigate(href);
  // Workspaces are a pending read at first: keys work before it settles.
  const workspaces = () => {
    try {
      return { list: frame.workspaces(), current: frame.workspaceId() };
    } catch {
      return { list: [] as MyWorkspace[], current: null };
    }
  };

  const setTheme = (theme: Theme) => () => void chooseTheme(theme).catch(() => undefined);

  const togglePanel = () => {
    if (panelOf(location.pathname, location.search)) {
      closePanel(location.pathname, location.search, (href) => navigate(href));
    }
  };

  const commands = (): Command[] => {
    const { list: all, current } = workspaces();
    const offline = connectivity() === 'offline' ? 'You’re offline' : undefined;
    const lastBoard = places()[0];
    const list: Command[] = [
      {
        id: 'palette',
        group: 'Help',
        title: 'Search or jump',
        keys: 'mod+k',
        run: frame.openPalette,
      },
      { id: 'search', group: 'Go to', title: 'Search cards', keys: '/', run: go('/search') },
      {
        id: 'share',
        group: 'Do',
        title: 'Copy a link to this page',
        run: () => void copyShareLink(location.pathname, location.search),
        disabled: canShare(location.pathname, location.search)
          ? undefined
          : 'This page cannot be shared',
      },
      { id: 'go.home', group: 'Go to', title: 'Home', keys: 'g h', run: go(HOME) },
      {
        id: 'go.bell',
        group: 'Go to',
        title: 'Notifications',
        keys: 'g n',
        run: () =>
          document.querySelector<HTMLButtonElement>('button[title="Notifications"]')?.click(),
      },
      {
        id: 'left',
        group: 'Do',
        title: 'Show or hide the left pane',
        keys: '[',
        run: frame.toggleLeft,
      },
      { id: 'right', group: 'Do', title: 'Close the right panel', keys: ']', run: togglePanel },
      { id: 'undo', group: 'Do', title: 'Undo the last action', keys: 'mod+z', run: undoLast },
      {
        id: 'shortcuts',
        group: 'Help',
        title: 'Keyboard shortcuts',
        keys: '?',
        run: frame.openShortcuts,
      },
      { id: 'help.docs', group: 'Help', title: 'Agent docs', run: go('/docs/mcp') },
      { id: 'help.contact', group: 'Help', title: 'Contact', run: go('/contact') },
      {
        id: 'theme.light',
        group: 'You',
        title: 'Light theme',
        disabled: offline,
        run: setTheme('light'),
      },
      {
        id: 'theme.dark',
        group: 'You',
        title: 'Dark theme',
        disabled: offline,
        run: setTheme('dark'),
      },
      {
        id: 'theme.system',
        group: 'You',
        title: 'System theme',
        disabled: offline,
        run: setTheme('system'),
      },
      {
        id: 'inbox.read',
        group: 'Do',
        title: 'Mark all notifications read',
        disabled: offline,
        run: markAllRead,
      },
      // Signing out has its own care (queued edits, push, other tabs): the
      // command opens the menu that owns it.
      { id: 'sign-out', group: 'You', title: 'Status and sign out', run: frame.openYou },
      ...ACCOUNT_SECTIONS.map((section): Command => ({
        id: `go.${section}`,
        group: 'Go to',
        title: ACCOUNT_SECTION_LABELS[section].label,
        run: go(accountPath(section)),
      })),
      ...all.map((workspace): Command => ({
        id: `go.ws.${workspace.id}`,
        group: 'Go to',
        title: `Workspace: ${workspace.name}`,
        run: go(workspacePath(workspace.id)),
      })),
    ];
    if (lastBoard) {
      list.push({
        id: 'go.board',
        group: 'Go to',
        title: 'Last board',
        keys: 'g b',
        run: go(carryPanel(boardPath(lastBoard.boardId), location.pathname, location.search)),
      });
    }
    if (current) {
      list.push(
        {
          id: 'go.people',
          group: 'Go to',
          title: 'People',
          keys: 'g p',
          run: go(peoplePath(current)),
        },
        { id: 'go.tags', group: 'Go to', title: 'Tags', keys: 'g t', run: go(tagsPath(current)) },
        {
          id: 'go.settings',
          group: 'Go to',
          title: 'Workspace settings',
          run: go(settingsPath(current)),
        },
        {
          id: 'create.invite',
          group: 'Create',
          title: 'Invite someone',
          run: go(peoplePath(current)),
        },
        { id: 'create.tag', group: 'Create', title: 'New tag', run: go(tagsPath(current)) },
      );
      if (mayCreateBoard(all.find((workspace) => workspace.id === current))) {
        list.push({
          id: 'create.board',
          group: 'Create',
          title: 'New board',
          disabled: offline,
          run: go(`${workspacePath(current)}?new=board`),
        });
      }
    }
    return list;
  };

  onSettled(() => {
    const remove = provideCommands(commands);
    // Screens register theirs too: the whole registry is read per press.
    const match = createKeyMatcher(allCommands);
    const onKey = (event: KeyboardEvent) => {
      const command = match(event);
      if (!command || command.disabled) return;
      event.preventDefault();
      command.run();
      track('command_run', { command: commandName(command.id), how: 'keys' });
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      remove();
    };
  });
}
