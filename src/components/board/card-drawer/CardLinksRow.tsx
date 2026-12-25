// The open card's links and its claim: see them, add or remove a link, and
// free a card whose agent is gone.
import { For, Show, createSignal } from 'solid-js';

import { ClaimMark, LinkChip, useLiveClaim } from '../CardMarks';
import { linkKey, type CardMark } from '../../../lib/card-links';

import type { CardView } from '../../../lib/boards';

const LABEL = 'w-16 shrink-0 text-xs font-medium text-neutral-400';
const ADD =
  'rounded-full border border-dashed border-neutral-300 px-2 py-0.5 text-[11px] font-medium text-neutral-500 hover:border-indigo-400 hover:text-indigo-600 dark:border-neutral-700 dark:hover:border-indigo-600';

export function CardLinksRow(props: {
  card: CardView | undefined;
  cards: CardView[];
  canEdit: boolean;
  onMark: (change: CardMark) => void;
}) {
  const claim = useLiveClaim(() => props.card?.claim);
  const [adding, setAdding] = createSignal(false);
  const [problem, setProblem] = createSignal<string | null>(null);
  // A card still being created has no row to hang a link on yet.
  const editable = () => props.canEdit && Boolean(props.card?.number);

  const close = () => {
    setAdding(false);
    setProblem(null);
  };
  const add = (raw: string) => {
    const key = linkKey(raw);
    if (!key) return setProblem('Paste a web address that starts with https://');
    const holds = (card: CardView | undefined) => card?.links?.some((link) => link.key === key);
    if (holds(props.card)) return setProblem('This link is already here.');
    const other = props.cards.find((card) => !card.resolved_at && holds(card));
    if (other && !props.card?.resolved_at)
      return setProblem(`This link is already on #${other.number} “${other.title}”.`);
    props.onMark({ link: { url: raw.trim() } });
    close();
  };

  return (
    <>
      <Show when={claim()}>
        {(held) => (
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <span class={LABEL}>Working</span>
            <ClaimMark claim={held()} />
            <Show when={editable()}>
              <button
                type="button"
                class={ADD}
                title="Let another agent take this card"
                onClick={() => props.onMark({ release: true })}
              >
                Release
              </button>
            </Show>
          </div>
        )}
      </Show>
      <Show when={editable() || (props.card?.links?.length ?? 0) > 0}>
        <div class="flex items-start gap-1.5 text-xs">
          <span class={`${LABEL} py-0.5`}>Links</span>
          <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <For each={props.card?.links ?? []}>
              {(link) => (
                <LinkChip link={link}>
                  <Show when={editable()}>
                    <button
                      type="button"
                      class="text-orb-text-3 hover:text-orb-text"
                      title="Remove link"
                      aria-label={`Remove link ${link.url}`}
                      onClick={() => props.onMark({ unlink: link.url })}
                    >
                      ×
                    </button>
                  </Show>
                </LinkChip>
              )}
            </For>
            <Show when={editable()}>
              <Show
                when={adding()}
                fallback={
                  <button type="button" class={ADD} onClick={() => setAdding(true)}>
                    + Add link
                  </button>
                }
              >
                <form
                  class="min-w-0 flex-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    add(String(new FormData(event.currentTarget).get('url') ?? ''));
                  }}
                >
                  <input
                    name="url"
                    inputmode="url"
                    autocomplete="off"
                    aria-label="Link address"
                    aria-invalid={problem() ? 'true' : undefined}
                    placeholder="https://…"
                    class="w-full min-w-40 px-2 py-0.5 text-xs"
                    autofocus
                    onInput={() => setProblem(null)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Escape') return;
                      // Escape leaves the field, not the whole card.
                      event.stopPropagation();
                      close();
                    }}
                    onBlur={(event) => {
                      if (!event.currentTarget.value.trim()) close();
                    }}
                  />
                </form>
              </Show>
            </Show>
            <Show when={problem()}>
              <p role="alert" class="w-full text-xs text-orb-danger">
                {problem()}
              </p>
            </Show>
          </div>
        </div>
      </Show>
    </>
  );
}
