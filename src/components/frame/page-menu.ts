// A right-click where nothing has a menu of its own: the row it is in, or the page.
import { allCommands } from '../../lib/commands/registry';
import { inTextField, itemsUnder, rowMenu } from '../ui/under-pointer';
import { openOnRightClick, type PointerItem } from '../ui/pointer-menu';

function ofPage(): PointerItem[] {
  const commands = allCommands();
  const item = (id: string): PointerItem[] => {
    const found = commands.find((command) => command.id === id);
    return found && !found.disabled ? [{ label: found.title, onSelect: found.run }] : [];
  };
  const here = commands
    .filter((command) => command.onPage && !command.disabled)
    .map((command): PointerItem => ({ label: command.title, onSelect: command.run }));
  const page: PointerItem[] = [
    { label: 'Back', onSelect: () => window.history.back() },
    { label: 'Forward', onSelect: () => window.history.forward() },
    { label: 'Reload', onSelect: () => window.location.reload() },
  ];
  return [
    ...here,
    ...[...item('palette'), ...item('share')].map((entry, at) =>
      at === 0 && here.length > 0 ? { ...entry, apart: true } : entry,
    ),
    ...page.map((entry, at) => (at === 0 ? { ...entry, apart: true } : entry)),
  ];
}

/** Last in line for `contextmenu`: cards and messages have answered before. */
export function openForPage(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element) || event.defaultPrevented || inTextField(target)) return;
  const row = rowMenu(target);
  const alone = !row && itemsUnder(target).length === 0;
  openOnRightClick(event, {
    label: row ? 'This row' : 'This page',
    on: row ? 'row' : 'page',
    items: () => row?.items ?? (alone ? ofPage() : []),
    about: row?.row,
    from: document.activeElement as HTMLElement | null,
  });
}
