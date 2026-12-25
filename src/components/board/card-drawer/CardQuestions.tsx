// What an agent asked, with the answers it offers. A click, or the person's own
// words, becomes that person's comment on the card. An agent that only marked
// the card as waiting gets a reply the same way.
import { For, Show, createSignal } from 'solid-js';

import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { FOCUS } from '../../ui/styles';
import { openQuestions, type CardMark, type CardQuestion } from '../../../lib/card-links';

import type { CardView } from '../../../lib/boards';

export function CardQuestions(props: {
  card: CardView | undefined;
  canEdit: boolean;
  onMark: (change: CardMark) => void;
}) {
  const open = () => (props.card?.resolved_at ? [] : openQuestions(props.card?.questions));
  const waits = () => !!props.card?.needs_you && !props.card.resolved_at && props.canEdit;
  return (
    <Show
      when={open().length > 0}
      fallback={
        <Show when={waits()}>
          <div class="shrink-0 px-5 pb-orb-2">
            <Reply
              about={props.card?.status_line ?? ''}
              onReply={(reply) => props.onMark({ reply })}
            />
          </div>
        </Show>
      }
    >
      <div class="flex max-h-[45%] shrink-0 flex-col gap-orb-2 overflow-y-auto px-5 pb-orb-2">
        <For each={open()} keyed={(q) => q.id}>
          {(question) => (
            <Question
              question={question()}
              canEdit={props.canEdit}
              onAnswer={(text) => props.onMark({ answer: { questionId: question().id, text } })}
            />
          )}
        </For>
      </div>
    </Show>
  );
}

export function Question(props: {
  question: CardQuestion;
  canEdit: boolean;
  onAnswer: (text: string) => void;
}) {
  return (
    <section
      data-question
      aria-label="Question from an agent"
      class="flex flex-col gap-orb-2 rounded-orb-sm border border-orb-line-2 bg-orb-surface p-orb-3 text-orb-sm"
    >
      <p class="flex items-start gap-orb-2 break-words text-orb-base text-orb-text">
        <span class="mt-0.5 text-orb-text-3" title={props.question.connection_name}>
          <Icon name="robot" />
        </span>
        <span class="min-w-0 flex-1">{props.question.question}</span>
      </p>
      <Show
        when={props.canEdit}
        fallback={<p class="text-orb-text-3">{props.question.choices.join(' · ')}</p>}
      >
        <div class="flex flex-wrap items-center gap-orb-2">
          <For each={props.question.choices}>
            {(choice) => (
              <button
                type="button"
                class={[
                  // A choice may be a sentence: the button grows with it.
                  'inline-flex min-h-(--orb-control-sm) flex-wrap items-center gap-x-orb-2 rounded-orb-sm border px-orb-2 py-orb-1 text-left font-medium text-orb-text hover:bg-orb-bg-2 pointer-coarse:min-h-11',
                  choice === props.question.recommended
                    ? 'border-orb-accent bg-orb-sel'
                    : 'border-orb-line-2',
                  FOCUS,
                ]}
                onClick={() => props.onAnswer(choice)}
              >
                {choice}
                <Show when={choice === props.question.recommended}>
                  <span class="text-orb-xs font-normal text-orb-text-3">Recommended</span>
                </Show>
              </button>
            )}
          </For>
        </div>
        <OwnWords onSend={props.onAnswer} />
      </Show>
    </section>
  );
}

/** For a card that waits without a question to click on. The line it waits
 *  with is quoted, so the answer says what it is about. */
export function Reply(props: { about: string; onReply: (body: string) => void }) {
  const send = (text: string) => {
    // The line is the agent's: it must not become this person's mentions.
    const about = props.about.replaceAll('](', '] (');
    props.onReply(about ? `> ${about}\n\n${text}` : text);
  };
  return (
    <div data-reply class="flex items-center gap-orb-2">
      <Button variant="secondary" size="sm" onClick={() => send('Yes, go ahead.')}>
        Yes, go ahead
      </Button>
      <div class="min-w-0 flex-1">
        <OwnWords onSend={send} />
      </div>
    </div>
  );
}

function OwnWords(props: { onSend: (text: string) => void }) {
  const [own, setOwn] = createSignal('');
  return (
    <form
      class="flex items-center gap-orb-2"
      onSubmit={(event) => {
        event.preventDefault();
        const text = own().trim();
        if (text) props.onSend(text);
      }}
    >
      <Input
        value={own()}
        onInput={setOwn}
        maxlength={2000}
        aria-label="Your own answer"
        placeholder="Or answer in your own words"
      />
      <Show when={own().trim()}>
        <Button type="submit" size="sm">
          Send
        </Button>
      </Show>
    </form>
  );
}
