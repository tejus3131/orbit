// What the thing under the pointer offers by itself, wherever it is drawn: a
// link, a file, or a row that has a menu button.
import { canShare, copyShareLink } from '../../lib/nav/share-link';
import { copyText, openTab, type PointerItem } from './pointer-menu';
import { menusOfButtons } from './Popover';

export const inTextField = (target: Element) =>
  !!target.closest('input, textarea, select, iframe, [contenteditable="true"]');

export const selectedText = () => window.getSelection()?.toString().trim() ?? '';

function ofFile(file: HTMLElement): PointerItem[] {
  const address = file.dataset.fileUrl;
  if (!address) return [];
  return [
    { label: 'Open file in a new tab', onSelect: () => openTab(address) },
    {
      label: 'Copy link',
      onSelect: () => void copyText(`${location.origin}/f/${file.dataset.file}`, 'Link copied.'),
    },
    {
      label: 'Download',
      onSelect: () =>
        void import('../files/save-file').then(({ saveFile }) =>
          saveFile(address, file.dataset.fileName ?? 'file'),
        ),
    },
  ];
}

function ofLink(link: HTMLAnchorElement): PointerItem[] {
  const { href, pathname, search } = link;
  if (link.protocol === 'mailto:') {
    const address = decodeURIComponent(pathname);
    return [{ label: 'Copy email address', onSelect: () => void copyText(address, 'Copied.') }];
  }
  if (!/^https?:$/.test(link.protocol)) return [];
  const ours = link.origin === window.location.origin;
  const copy = () =>
    ours && canShare(pathname, search)
      ? copyShareLink(pathname, search)
      : copyText(href, 'Link copied.');
  return [
    ...(ours ? [{ label: 'Open', onSelect: () => link.click() }] : []),
    { label: 'Open in a new tab', onSelect: () => openTab(href) },
    { label: 'Copy link', onSelect: () => void copy() },
  ];
}

export function itemsUnder(target: Element): PointerItem[] {
  const file = target.closest<HTMLElement>('[data-file]');
  if (file) return ofFile(file);
  const link = target.closest<HTMLAnchorElement>('a[href]');
  return link ? ofLink(link) : [];
}

/** The row around `target` that has a menu, its own or its button's, and what
 *  that offers. */
export function rowMenu(target: Element): { row: HTMLElement; items: PointerItem[] } | null {
  let row = target.closest<HTMLElement>(ROW);
  while (row) {
    const own = menusOfButtons.get(row)?.();
    if (own?.length) return { row, items: [...own] };
    for (const button of row.querySelectorAll('[aria-haspopup="menu"]')) {
      const items = menusOfButtons.get(button)?.();
      if (items?.length) return { row, items: [...items] };
    }
    row = row.parentElement?.closest<HTMLElement>(ROW) ?? null;
  }
  return null;
}
const ROW = 'li, header, [data-menu-row]';
