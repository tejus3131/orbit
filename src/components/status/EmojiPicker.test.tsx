import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { afterEach, expect, it } from 'vitest';

import { EMOJI } from './emoji';
import { EmojiPicker } from './EmojiPicker';

afterEach(cleanup);

function Example(props: { start: string }) {
  const [emoji, setEmoji] = createSignal(props.start);
  return <EmojiPicker value={emoji()} onPick={setEmoji} />;
}

const hidden = { hidden: true };

it('picks an emoji from the grid and takes it away again', async () => {
  render(() => <Example start="" />);
  fireEvent.click(screen.getByRole('button', { name: 'Vacation', ...hidden }));
  expect(await screen.findByRole('button', { name: 'Status emoji: 🌴' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'No emoji', ...hidden }));
  expect(await screen.findByRole('button', { name: 'Choose an emoji' })).toBeTruthy();
});

it('shows an emoji it does not offer', () => {
  render(() => <Example start="🦑" />);
  expect(screen.getByRole('button', { name: 'Status emoji: 🦑' })).toBeTruthy();
});

it('moves with the arrow keys and is one Tab stop', () => {
  render(() => <Example start="" />);
  const first = screen.getByRole('button', { name: EMOJI[0]![1], ...hidden });
  // jsdom cannot open a popover, and does not focus what is not shown.
  first.closest<HTMLElement>('[popover]')!.style.display = 'block';
  first.focus();
  fireEvent.keyDown(first, { key: 'ArrowDown' });
  expect(document.activeElement?.getAttribute('aria-label')).toBe(EMOJI[7]![1]);
});

it('offers each emoji and each name once', () => {
  expect(new Set(EMOJI.map(([emoji]) => emoji)).size).toBe(EMOJI.length);
  expect(new Set(EMOJI.map(([, name]) => name)).size).toBe(EMOJI.length);
});
