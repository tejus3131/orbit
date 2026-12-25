// Everything on the board that waits for a person, answered from here: the
// card itself is one click away for when the question is not enough.
import { For, Show } from 'solid-js';

import type { CardView, ListRow } from '../../lib/boards';
import { openQuestions, type CardMark } from '../../lib/card-links';
import { PriorityPill } from '../PriorityPill';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/States';
import { FOCUS } from '../ui/styles';
import { Question, Reply } from './card-drawer/CardQuestions';

export function NeedsYouPanel(props: {
  cards: CardView[];
  lists: ListRow[];
  canEdit: boolean;
  onOpen: (cardId: string, clientOp: string | null) => void;
  onMark: (cardId: string, change: CardMark) => void;
}) {
  const listName = (id: string) => props.lists.find((list) => list.id === id)?.name;
  return (
    <Show
      when={props.cards.length > 0}
      fallback={<EmptyState icon="check-circle" title="Nothing here needs you" />}
    >
      <ul class="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <For each={props.cards} keyed={(card) => card.id}>
          {(card) => (
            <li
              data-waiting={card().id}
              class="flex flex-col gap-orb-2 border-b border-orb-line px-orb-4 py-orb-3"
            >
              <button
                type="button"
                title="Open the card"
                class={`rounded-orb-sm text-left hover:underline ${FOCUS}`}
                onClick={() => props.onOpen(card().id, card().client_op ?? null)}
              >
                <span class="text-orb-sm text-orb-text-3">#{card().number}</span>{' '}
                <span class="text-orb-base font-medium break-words text-orb-text">
                  {card().title}
                </span>
              </button>
              <p class="flex flex-wrap items-center gap-orb-2 text-orb-sm text-orb-text-2">
                <Show when={card().priority}>
                  {(priority) => <PriorityPill priority={priority()} />}
                </Show>
                <span class="text-orb-text-3">{listName(card().list_id)}</span>
                <Show when={card().status_line}>
                  <span class="min-w-0 break-words">{card().status_line}</span>
                </Show>
              </p>
              <For
                each={openQuestions(card().questions)}
                keyed={(question) => question.id}
                fallback={
                  <>
                    <Show when={props.canEdit}>
                      <Reply
                        about={card().status_line}
                        onReply={(reply) => props.onMark(card().id, { reply })}
                      />
                    </Show>
                    <span class="flex gap-orb-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => props.onOpen(card().id, card().client_op ?? null)}
                      >
                        Open card
                      </Button>
                      <Show when={props.canEdit}>
                        <Button
                          variant="ghost"
                          size="sm"
                          title="It no longer needs anyone"
                          onClick={() => props.onMark(card().id, { seen: true })}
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
                    onAnswer={(text) =>
                      props.onMark(card().id, { answer: { questionId: question().id, text } })
                    }
                  />
                )}
              </For>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}
