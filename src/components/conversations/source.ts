// The messages of one direct message or channel, live: the newest page, and
// after that only the messages a notice names.
import type { ChatSource } from '../board/chat/source';
import type { BoardMessageRow } from '../../lib/boards';
import { cachedStream, cancelSignal, cancellable } from '../../lib/cache';
import {
  editMessage,
  readMessages,
  readTheseMessages,
  sendMessage,
  type Conversation,
} from '../../lib/conversations/api';
import { onConversationNews, sawUpTo } from '../../lib/conversations/store';
import { deleteBoardMessage } from '../../lib/boards';
import { CHAT_PAGE } from '../../lib/earlier';
import { connectivity } from '../../lib/offline-state';
import { TALK_QUEUE_KIND } from '../../lib/outbox-authors';
import { track } from '../../lib/telemetry';

/** Several messages in one breath are one read. */
const BURST_MS = 60;
/** After a read that did not answer. */
const AGAIN_MS = 3_000;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What was read replaces what was there; what was asked for and is missing is
 *  gone. The newest page stays a page. */
export function foldMessages(
  list: readonly BoardMessageRow[],
  asked: readonly string[],
  read: readonly BoardMessageRow[],
): BoardMessageRow[] {
  const oldest = list.length >= CHAT_PAGE ? (list[0]?.seq ?? 0) : 0;
  return [
    ...list.filter((row) => !asked.includes(row.id)),
    // A change to an older page's message is not part of the newest page.
    ...read.filter((row) => (row.seq ?? 0) >= oldest),
  ]
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    .slice(-CHAT_PAGE);
}

async function* live(id: string, stopped: { promise: Promise<void> }) {
  let wake: (() => void) | null = null;
  let named = new Set<string>();
  let all = true;
  let over = false;
  let list: BoardMessageRow[] = [];
  void stopped.promise.then(() => {
    over = true;
    wake?.();
  });
  const forget = onConversationNews(id, (messageId) => {
    if (messageId) named.add(messageId);
    else all = true;
    wake?.();
  });
  try {
    while (!over) {
      if (!all && named.size === 0) {
        await new Promise<void>((resolve) => (wake = resolve));
        wake = null;
        await wait(BURST_MS);
        continue;
      }
      const whole = all;
      const asked = [...named];
      all = false;
      named = new Set();
      try {
        list = whole
          ? await readMessages(id)
          : foldMessages(list, asked, await readTheseMessages(asked));
      } catch (error) {
        // The first read's failure is the page's to show; later ones are tried
        // again, or asked for anew when the connection is back.
        if (list.length === 0 && whole) throw error;
        all = true;
        if (connectivity() === 'offline') return;
        await wait(AGAIN_MS);
        continue;
      }
      if (!over) yield list;
    }
  } finally {
    forget();
  }
}

export function conversationSource(conversation: () => Conversation | undefined): ChatSource {
  return {
    stream: (id) => {
      const signal = cancelSignal();
      const stream = cachedStream(`conversation:${id}`, () => live(id, signal));
      return cancellable(stream, () => {
        signal.fire();
        stream.cancel();
      });
    },
    status: () => 'connected',
    newest: (id) => readMessages(id),
    before: (id, seq) => readMessages(id, seq),
    send: sendMessage,
    edit: editMessage,
    remove: deleteBoardMessage,
    seen: (id, list) => {
      const seq = list.at(-1)?.seq;
      if (seq) whenSeen(() => sawUpTo(id, seq));
    },
    deletesAs: () => {
      const one = conversation();
      return one?.manages ? { role: 'channel_manager', teamId: null } : null;
    },
    indexKey: (id) => `conversation-ids:${id}`,
    draftKey: (id) => `talk:${id}`,
    queueKind: TALK_QUEUE_KIND,
    called: 'a conversation',
    shutOut: 'are not in this conversation',
    onSent: (_, { reply, files }) =>
      track('conversation_message_sent', {
        kind: conversation()?.kind ?? 'channel',
        reply,
        files,
      }),
  };
}

/** Behind another tab nothing is read yet. */
function whenSeen(run: () => void): void {
  if (document.visibilityState === 'visible') return run();
  const look = () => {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', look);
    run();
  };
  document.addEventListener('visibilitychange', look);
}
