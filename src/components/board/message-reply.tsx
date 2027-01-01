// Answering a message: the quote above an answer, the quote above the text box
// while you write one, and the menu with what you can do to a message.
// The board chat and a card's comments share all three (ADR-0051).
import { Show, createEffect, onSettled } from 'solid-js';

import { whoDid } from '../../lib/notification-text';
import { excerptOf } from '../../lib/excerpt';
import { quoteOf, type Quote } from '../../lib/quote';
import type { CommentRow } from '../../lib/boards';
import type { Member, TeamView } from '../../lib/workspaces';
import { IconButton, buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';
import {
  copyText,
  openBelow,
  openOnHold,
  openOnRightClick,
  type PointerItem,
} from '../ui/pointer-menu';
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
        'mt-orb-1 rounded-r-orb-xs border-l-2 border-orb-line-2 pl-orb-2 pr-orb-1 text-left hover:border-orb-text-3 hover:text-orb-text pointer-coarse:min-h-11',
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

/** What you can do to a message, in the menu a right-click or a long press
 *  opens anywhere on it. Drawn is only the way in for the keyboard: a button
 *  beside the message, there while it has the focus. Put it last in the row. */
export function MessageActions(props: {
  what: 'message' | 'comment';
  onReply?: () => void;
  onCopyLink?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  let button!: HTMLButtonElement;
  const items = (): PointerItem[] => {
    const text = button.parentElement?.querySelector<HTMLElement>('.orb-bubble')?.innerText.trim();
    const all: PointerItem[] = [
      { label: 'Reply', onSelect: props.onReply },
      { label: 'Copy link', onSelect: props.onCopyLink },
      {
        label: 'Copy text',
        onSelect: text ? () => void copyText(text, 'Text copied.') : undefined,
      },
      { label: 'Edit', onSelect: props.onEdit },
      { label: 'Delete', onSelect: props.onDelete, danger: true },
    ];
    return all.filter((item) => item.onSelect !== undefined);
  };
  const menu = () => ({
    label: `This ${props.what}`,
    on: props.what,
    items,
    about: button.parentElement,
  });
  onSettled(() => {
    const row = button.parentElement;
    if (!row) return;
    const onMenu = (event: MouseEvent) => openOnRightClick(event, menu());
    row.addEventListener('contextmenu', onMenu);
    const letGo = openOnHold(row, menu);
    return () => {
      row.removeEventListener('contextmenu', onMenu);
      letGo();
    };
  });
  return (
    <button
      ref={button}
      type="button"
      aria-haspopup="menu"
      aria-label={`Actions for this ${props.what}`}
      class={[
        buttonClass('ghost', 'sm'),
        'sr-only focus-visible:not-sr-only focus-visible:self-center',
      ]}
      onClick={() => openBelow(button, menu())}
    >
      <Icon name="dots-three" />
    </button>
  );
}
