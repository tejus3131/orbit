// Answering a message: the quote above an answer, the quote above the text box
// while you write one, and the small bar with what you can do to a message.
// The board chat and a card's comments share all three (ADR-0051).
import { For, Show, createEffect, createSignal, onSettled } from 'solid-js';

import { whoDid } from '../../lib/notification-text';
import { excerptOf } from '../../lib/excerpt';
import { quoteOf, type Quote } from '../../lib/quote';
import type { CommentRow } from '../../lib/boards';
import type { Member, TeamView } from '../../lib/workspaces';
import { Button, IconButton } from '../ui/Button';
import type { IconName } from '../ui/icon-paths';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';
import { FOCUS } from '../ui/styles';

type Reader = { myId: string | null; members: Member[]; teams: TeamView[] };

/** The name as it is now, and one line of the text. */
function face(quote: Quote, what: 'message' | 'comment', reader: Reader) {
  const nameOf = (id: string) =>
    reader.members.find((member) => member.person_id === id)?.display_name ??
    reader.teams.find((team) => team.id === id)?.name;
  const writer = reader.members.find((member) => member.user_id === quote.author_id);
  const mine = quote.author_id !== null && quote.author_id === reader.myId;
  return {
    who: whoDid(writer?.display_name ?? quote.author, mine, quote.agent),
    text: quote.deleted
      ? `This ${what} was deleted`
      : excerptOf(quote.body, nameOf) || 'Picture or link',
  };
}

const LINE = 'flex min-w-0 max-w-full items-center gap-orb-2 text-orb-sm text-orb-text-2';

function Line(props: { quote: Quote; what: 'message' | 'comment'; reader: Reader }) {
  const shown = () => face(props.quote, props.what, props.reader);
  return (
    <>
      <span class="max-w-[45%] shrink-0 truncate font-medium">{shown().who}</span>
      <span class={['min-w-0 truncate', { italic: !!props.quote.deleted }]}>{shown().text}</span>
    </>
  );
}

/** Above an answer. `rows` are the loaded messages: the original's own row is
 *  newer than what the answer carries. */
export function MessageQuote(
  props: Reader & {
    quote: Quote;
    what: 'message' | 'comment';
    rows: readonly CommentRow[];
    onOpen: (id: string) => void;
  },
) {
  const quote = () => {
    const row = props.rows.find((entry) => entry.id === props.quote.id);
    return row ? quoteOf(row) : props.quote;
  };
  return (
    <button
      type="button"
      data-quote={props.quote.id}
      title={`Go to this ${props.what}`}
      class={[
        LINE,
        FOCUS,
        'mt-orb-1 rounded-orb-xs border-l-2 border-orb-line-2 pl-orb-2 pr-orb-1 text-left hover:border-orb-text-3 hover:text-orb-text pointer-coarse:min-h-11',
      ]}
      onClick={() => props.onOpen(props.quote.id)}
    >
      <span class="sr-only">In reply to </span>
      <Line quote={quote()} what={props.what} reader={props} />
    </button>
  );
}

/** Above the text box, inside its form. */
export function ReplyTo(
  props: Reader & {
    row: CommentRow | null;
    what: 'message' | 'comment';
    /** The loaded messages: the one being answered can still change. */
    rows: readonly CommentRow[];
    onDrop: () => void;
  },
) {
  let line: HTMLDivElement | undefined;
  const focusBox = () =>
    line
      ?.closest('form')
      ?.querySelector<HTMLElement>('textarea, [contenteditable="true"]')
      ?.focus();
  createEffect(
    () => props.row?.id,
    (id) => {
      if (id) queueMicrotask(focusBox);
    },
  );
  return (
    <Show when={props.row}>
      {(row) => (
        <div ref={(el) => (line = el)} data-reply-to={row().id} class="flex items-center gap-orb-2">
          <Icon name="arrow-bend-up-left" />
          <div class={[LINE, 'flex-1']}>
            <span class="sr-only">Replying to </span>
            <Line
              quote={quoteOf(props.rows.find((entry) => entry.id === row().id) ?? row())}
              what={props.what}
              reader={props}
            />
          </div>
          <IconButton
            icon="x"
            label="Don't reply to this"
            size="sm"
            onClick={() => {
              focusBox();
              props.onDrop();
            }}
          />
        </div>
      )}
    </Show>
  );
}

type Action = { label: string; icon: IconName; danger?: boolean; run: () => void };

/** What you can do to a message: on the pointer and on focus, over the empty
 *  end of its first line, so nothing moves. A finger has no hover: there it is
 *  one button that is always there. Put it last in a `group relative` row. */
export function MessageActions(props: {
  what: 'message' | 'comment';
  /** Your own are on the right, so theirs is the left end. */
  mine: boolean;
  onReply?: () => void;
  onCopyLink?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const [touch, setTouch] = createSignal(false);
  onSettled(() => {
    setTouch(window.matchMedia?.('(pointer: coarse)').matches ?? false);
  });
  const actions = (): Action[] => {
    const all: (Omit<Action, 'run'> & { run?: () => void })[] = [
      { label: 'Reply', icon: 'arrow-bend-up-left', run: props.onReply },
      { label: 'Copy link', icon: 'link', run: props.onCopyLink },
      { label: `Edit ${props.what}`, icon: 'pencil-simple', run: props.onEdit },
      { label: `Delete ${props.what}`, icon: 'trash', run: props.onDelete, danger: true },
    ];
    return all.filter((action): action is Action => action.run !== undefined);
  };
  const side = () => (props.mine ? 'left-0' : 'right-0');
  return (
    <Show when={actions().length > 0}>
      <Show
        when={!touch()}
        fallback={
          <div class={`absolute -top-orb-3 ${side()}`}>
            <Menu
              button={<Icon name="dots-three" />}
              label={`More for this ${props.what}`}
              variant="ghost"
              size="sm"
              items={actions().map((action) => ({
                label: action.label,
                icon: action.icon,
                danger: action.danger,
                onSelect: action.run,
              }))}
            />
          </div>
        }
      >
        <div
          class={[
            `absolute -top-orb-3 z-10 flex rounded-orb-sm border border-orb-line bg-orb-surface ${side()}`,
            'opacity-0 transition-opacity duration-orb-1 group-focus-within:opacity-100 group-hover:opacity-100',
          ]}
        >
          <For each={actions()}>
            {(action) => (
              <Button
                variant="ghost"
                size="sm"
                title={action.label}
                aria-label={action.label}
                onClick={() => action.run()}
              >
                <Icon name={action.icon} />
              </Button>
            )}
          </For>
        </div>
      </Show>
    </Show>
  );
}
