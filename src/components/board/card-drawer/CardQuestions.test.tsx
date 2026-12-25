// One click answers what an agent asked; the person's own words do too.
import { fireEvent, render } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { expect, it, vi } from 'vitest';

import { CardQuestions } from './CardQuestions';
import type { CardView } from '../../../lib/boards';

const question = { id: 'q1', question: 'Ship it?', choices: ['Yes', 'No'], recommended: 'Yes' };
const show = (patch: object = {}, canEdit = true) => {
  const onMark = vi.fn();
  const card = { resolved_at: null, questions: [question], ...patch } as unknown as CardView;
  return {
    onMark,
    ...render(() => <CardQuestions card={card} canEdit={canEdit} onMark={onMark} />),
  };
};

it('answers with the choice that was clicked, and marks the recommended one', () => {
  const view = show();
  expect(view.getByRole('button', { name: /Yes/ }).textContent).toContain('Recommended');
  fireEvent.click(view.getByRole('button', { name: 'No' }));
  expect(view.onMark).toHaveBeenCalledWith({ answer: { questionId: 'q1', text: 'No' } });
  view.unmount();
});

it('takes an answer in the own words', () => {
  const view = show();
  fireEvent.input(view.getByRole('textbox'), { target: { value: ' Tomorrow ' } });
  flush();
  fireEvent.click(view.getByRole('button', { name: 'Send' }));
  expect(view.onMark).toHaveBeenCalledWith({ answer: { questionId: 'q1', text: 'Tomorrow' } });
  view.unmount();
});

it('shows nothing once answered, on a finished card, or on an old cached one', () => {
  for (const patch of [
    { questions: [{ ...question, answer: 'Yes' }] },
    { resolved_at: '2026-01-01' },
    { questions: undefined },
  ]) {
    const view = show(patch);
    expect(view.container.querySelector('[data-question]')).toBeNull();
    view.unmount();
  }
});

it('someone who may only look sees the question without buttons', () => {
  const view = show({}, false);
  expect(view.container.textContent).toContain('Yes · No');
  expect(view.queryByRole('button')).toBeNull();
  view.unmount();
});
