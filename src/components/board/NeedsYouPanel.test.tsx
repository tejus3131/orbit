// The panel is the short way to answer: the card is opened only when wanted.
import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';

import type { CardView, ListRow } from '../../lib/boards';
import { NeedsYouPanel } from './NeedsYouPanel';

const question = { id: 'q1', question: 'Ship it?', choices: ['Yes', 'No'], recommended: 'Yes' };
const card = (patch: object) =>
  ({ id: 'c1', number: 7, title: 'Release', list_id: 'l1', questions: [], ...patch }) as never;

function open(cards: CardView[], canEdit = true) {
  const onOpen = vi.fn();
  const onMark = vi.fn();
  render(() => (
    <NeedsYouPanel
      cards={cards}
      lists={[{ id: 'l1', name: 'Review' }] as ListRow[]}
      canEdit={canEdit}
      onOpen={onOpen}
      onMark={onMark}
    />
  ));
  return { onOpen, onMark };
}
afterEach(cleanup);

it('answers a question without opening its card', () => {
  const { onOpen, onMark } = open([card({ questions: [question] })]);
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  expect(onMark).toHaveBeenCalledWith('c1', { answer: { questionId: 'q1', text: 'No' } });
  expect(onOpen).not.toHaveBeenCalled();
});

it('opens the card from its title', () => {
  const { onOpen } = open([card({ questions: [question] })]);
  fireEvent.click(screen.getByTitle('Open the card'));
  expect(onOpen).toHaveBeenCalledWith('c1', null);
});

it('a card without a question can be opened or cleared', () => {
  const { onMark } = open([card({ status_line: 'Waiting for the key' })]);
  expect(screen.getByText('Waiting for the key')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(onMark).toHaveBeenCalledWith('c1', { seen: true });
});

it('a card without a question can be told yes, or anything else', () => {
  const { onMark } = open([card({ status_line: 'Yes or no: publish [it](x)?' })]);
  fireEvent.click(screen.getByRole('button', { name: 'Yes, go ahead' }));
  expect(onMark).toHaveBeenCalledWith('c1', {
    reply: '> Yes or no: publish [it] (x)?\n\nYes, go ahead.',
  });
  const field = screen.getByLabelText('Your own answer');
  fireEvent.input(field, { target: { value: 'Not yet' } });
  flush();
  fireEvent.submit(field.closest('form')!);
  expect(onMark).toHaveBeenLastCalledWith('c1', {
    reply: '> Yes or no: publish [it] (x)?\n\nNot yet',
  });
});

it('someone who may only look can open, not clear', () => {
  open([card({})], false);
  expect(screen.getByRole('button', { name: 'Open card' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Yes, go ahead' })).toBeNull();
});

it('says so when nothing waits', () => {
  open([]);
  expect(screen.getByText('Nothing here needs you')).toBeTruthy();
});
