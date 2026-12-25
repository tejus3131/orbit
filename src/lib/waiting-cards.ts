// The cards that wait for the reader, for Home. An answer shows at once, and
// the server's list takes over when no answer is still on its way.
import { createEffect, createSignal } from 'solid-js';

import type { WaitingRow } from './activity';
import { sendCardMark } from './board-outbox/direct-sends';
import { marked, type CardMark } from './card-links';
import { showToast } from './toasts';

export function createWaitingCards(
  read: () => WaitingRow[] | null,
  retry: () => void,
  send: typeof sendCardMark = sendCardMark,
) {
  const [cards, setCards] = createSignal<WaitingRow[]>([], { ownedWrite: true });
  let sending = 0;
  createEffect(read, (rows) => {
    if (rows && sending === 0) setCards(rows);
  });
  const mark = (cardId: string, change: CardMark) => {
    setCards((rows) =>
      rows.flatMap((row) => {
        if (row.id !== cardId) return [row];
        const next = marked({ links: [], claim: null, questions: row.questions }, change);
        return next.needs_you ? [{ ...row, questions: next.questions ?? row.questions }] : [];
      }),
    );
    sending += 1;
    void send(cardId, change)()
      .catch((cause: unknown) => {
        showToast({
          tone: 'danger',
          message: cause instanceof Error ? cause.message : 'Could not send that answer',
        });
      })
      .finally(() => {
        sending -= 1;
        if (sending === 0) retry();
      });
  };
  return { cards, mark };
}
