import { render } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';

import { provideCommands } from '../../lib/commands/registry';
import { Menu } from '../ui/Popover';
import { closePointerMenu, pointerMenu } from '../ui/pointer-menu';
import { openForPage } from './page-menu';

const at = (el: Element) => {
  const stop = (event: Event) => openForPage(event as MouseEvent);
  window.addEventListener('contextmenu', stop);
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
  el.dispatchEvent(event);
  window.removeEventListener('contextmenu', stop);
  flush();
  return pointerMenu()
    ?.items()
    .map((item) => item.label);
};

afterEach(() => {
  closePointerMenu();
  flush();
});

it('offers the menu of the row, with its link first', () => {
  const run = vi.fn();
  const { container } = render(() => (
    <ul>
      <li>
        <p>Mia</p>
        <a href="/home/mia">Mia</a>
        <Menu button="Actions" items={[{ label: 'Remove', onSelect: run }]} />
      </li>
    </ul>
  ));
  expect(at(container.querySelector('p')!)).toEqual(['Remove']);
  pointerMenu()!.items()[0]!.onSelect!();
  expect(run).toHaveBeenCalledOnce();
  expect(at(container.querySelector('a')!)).toEqual([
    'Open',
    'Open in a new tab',
    'Copy link',
    'Remove',
  ]);
});

it('offers the page elsewhere, but nothing in a text box', () => {
  const remove = provideCommands(() => [
    { id: 'x', group: 'Do', title: 'New card', onPage: true, run: () => {} },
    { id: 'y', group: 'Do', title: 'Sign out', run: () => {} },
    { id: 'palette', group: 'Help', title: 'Search or jump', run: () => {} },
  ]);
  const { container } = render(() => (
    <div>
      <p>Nothing here</p>
      <input />
    </div>
  ));
  expect(at(container.querySelector('p')!)).toEqual([
    'New card',
    'Search or jump',
    'Back',
    'Forward',
    'Reload',
  ]);
  closePointerMenu();
  flush();
  expect(at(container.querySelector('input')!)).toBeUndefined();
  remove();
});
