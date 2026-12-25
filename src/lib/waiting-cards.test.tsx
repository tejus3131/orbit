import { createRoot, createSignal, flush } from 'solid-js';
import { expect, it, vi } from 'vitest';

import type { WaitingRow } from './activity';

vi.mock('./board-outbox/direct-sends', () => ({ sendCardMark: vi.fn() }));
vi.mock('./activity', () => ({}));
import { createWaitingCards } from './waiting-cards';
import { toast } from './toasts';

const q = (id: string) => ({ id, question: id, choices: ['Yes', 'No'], recommended: 'Yes' });
const row = (id: string, questions = [q('q1')]) =>
  ({ id, number: 1, title: id, questions, status_line: '' }) as unknown as WaitingRow;

function setup(rows: WaitingRow[]) {
  const sends: { ok: () => void; fail: (e: Error) => void }[] = [];
  const retry = vi.fn();
  const made = createRoot(() => {
    const [data, setData] = createSignal<WaitingRow[] | null>(rows);
    const waiting = createWaitingCards(
      data,
      retry,
      () => () => new Promise<never>((ok, fail) => sends.push({ ok: ok as () => void, fail })),
    );
    return { ...waiting, setData };
  });
  flush();
  return { ...made, sends, retry, ids: () => made.cards().map((card) => card.id) };
}
const settle = async () => {
  await new Promise((done) => setTimeout(done));
  flush();
};

it('takes an answered card away at once, and keeps one that still asks', () => {
  const { mark, ids, cards } = setup([row('a'), row('b', [q('q1'), q('q2')])]);
  mark('a', { answer: { questionId: 'q1', text: 'Yes' } });
  mark('b', { answer: { questionId: 'q1', text: 'No' } });
  flush();
  expect(ids()).toEqual(['b']);
  expect(cards()[0]!.questions.map((each) => each.answer)).toEqual(['No', undefined]);
});

it('an older list does not bring back what is being answered', async () => {
  const { mark, ids, setData, sends, retry } = setup([row('a'), row('b')]);
  mark('a', { reply: 'Go' });
  mark('b', { seen: true });
  setData([row('a'), row('b')]);
  flush();
  expect(ids()).toEqual([]);
  sends[0]!.ok();
  await settle();
  expect(retry).not.toHaveBeenCalled();
  sends[1]!.ok();
  await settle();
  expect(retry).toHaveBeenCalledOnce();
});

it('says why an answer did not go through, and reads the list again', async () => {
  const { mark, sends, retry } = setup([row('a')]);
  mark('a', { answer: { questionId: 'q1', text: 'Yes' } });
  sends[0]!.fail(new Error('Mia answered first'));
  await settle();
  expect(toast()?.message).toBe('Mia answered first');
  expect(retry).toHaveBeenCalledOnce();
});
