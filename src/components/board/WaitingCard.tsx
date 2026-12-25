// One card that waits for a person, answered where it is listed: the board's
// Needs you panel and Home. The card itself is one click away.
import { For, Show } from 'solid-js';

import { openQuestions, type CardMark, type CardQuestion } from '../../lib/card-links';
import { PriorityPill } from '../PriorityPill';
import { Button } from '../ui/Button';
import { FOCUS } from '../ui/styles';
import { Question, Reply } from './card-drawer/CardQuestions';

export type Waiting = {
  id: string;
  number: number | null;
  title: string;
  priority: string | null;
  status_line: string;
  questions: CardQuestion[];
};

export function WaitingCard(props: {
  card: Waiting;
  /** The list on a board, the board on Home. */
  where: string | undefined;
  canEdit: boolean;
  onOpen: () => void;
  onMark: (change: CardMark) => void;
}) {
  return (
    <li
      data-waiting={props.card.id}
      class="flex flex-col gap-orb-2 border-b border-orb-line px-orb-4 py-orb-3 last:border-b-0"
    >
      <button
        type="button"
        title="Open the card"
        class={`rounded-orb-sm text-left hover:underline ${FOCUS}`}
        onClick={() => props.onOpen()}
      >
        <span class="text-orb-sm text-orb-text-3">#{props.card.number}</span>{' '}
        <span class="text-orb-base font-medium break-words text-orb-text">{props.card.title}</span>
      </button>
      <p class="flex flex-wrap items-center gap-orb-2 text-orb-sm text-orb-text-2">
        <Show when={props.card.priority}>
          {(priority) => <PriorityPill priority={priority()} />}
        </Show>
        <span class="text-orb-text-3">{props.where}</span>
        <Show when={props.card.status_line}>
          <span class="min-w-0 break-words">{props.card.status_line}</span>
        </Show>
      </p>
      <For
        each={openQuestions(props.card.questions)}
        keyed={(question) => question.id}
        fallback={
          <>
            <Show when={props.canEdit}>
              <Reply about={props.card.status_line} onReply={(reply) => props.onMark({ reply })} />
            </Show>
            <span class="flex gap-orb-1">
              <Button variant="ghost" size="sm" onClick={() => props.onOpen()}>
                Open card
              </Button>
              <Show when={props.canEdit}>
                <Button
                  variant="ghost"
                  size="sm"
                  title="It no longer needs anyone"
                  onClick={() => props.onMark({ seen: true })}
                >
                  Clear
                </Button>
              </Show>
            </span>
          </>
        }
      >
        {(question) => (
          <Question
            question={question()}
            canEdit={props.canEdit}
            onAnswer={(text) => props.onMark({ answer: { questionId: question().id, text } })}
          />
        )}
      </For>
    </li>
  );
}
