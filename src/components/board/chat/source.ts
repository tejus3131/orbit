// Where a chat's messages come from and go to. The board chat and the direct
// messages and channels share everything else (messages.ts).
import type { BoardMessageRow } from '../../../lib/boards';
import type { WithheldMentions } from '../../../lib/boards/chat';
import { cachedStream, cancelSignal, type CancellableStream } from '../../../lib/cache';
import { boardChatIndexKey } from '../../../lib/chat-cache';
import { stampBoardChatSeen } from '../../../lib/board-chat-seen';
import { chatSlice } from '../../../lib/board-slices';
import { boardTopicArm } from '../../../lib/rt/topic-arm';
import { CHAT_QUEUE_KIND } from '../../../lib/outbox-authors';
import {
  boardSeed,
  deleteBoardMessage,
  editBoardMessage,
  getBoardChatPage,
  getBoardChatSnapshot,
  postBoardMessage,
} from '../../../lib/boards';
import { captureChatMessageSent, type Sent } from '../../../lib/telemetry';

/** In what role somebody deletes the message of another. */
export type DeletesAs = {
  role: 'owner' | 'admin' | 'team_admin' | 'channel_manager';
  teamId: string | null;
};

export type ChatSource = {
  /** The newest messages, from the device first, then live. `cancel` ends it. */
  stream: (id: string) => CancellableStream<BoardMessageRow[]>;
  status: (id: string) => ReturnType<typeof boardSeed.status>;
  newest: (id: string) => Promise<BoardMessageRow[]>;
  before: (id: string, seq: number, limit: number) => Promise<BoardMessageRow[]>;
  send: (
    id: string,
    body: string,
    clientOp: string,
    replyTo: string | null,
  ) => Promise<{ id: string; withheld: WithheldMentions }>;
  edit: (messageId: string, body: string) => Promise<void>;
  remove: (messageId: string) => Promise<void>;
  /** These are on screen. */
  seen: (id: string, list: readonly BoardMessageRow[]) => void;
  deletesAs: () => DeletesAs | null;
  indexKey: (id: string) => string;
  draftKey: (id: string) => string;
  queueKind: string;
  /** "Send “…” to ___" */
  called: string;
  /** Why somebody named here hears nothing: "they ___." */
  shutOut: string;
  onSent: (id: string, sent: Sent) => void;
};

export function boardSource(props: {
  myWsRole: 'owner' | 'admin' | null;
  myTeamAdmin: { teamId: string } | null;
}): ChatSource {
  // Phase 4 (ADR-3): the chat panel consumes the board TOPIC's chat slice —
  // liveQuery dedupes by (name + args), so this shares the board engine's
  // one connection instead of opening its own producer and socket.
  const topicLive = boardSeed;
  return {
    stream: (key) => {
      const signal = cancelSignal();
      const stream = cachedStream(
        `board-chat:${key}`,
        // Perf mark: chat panel open → first value. Warm opens paint the
        // cached page instantly (cachedStream owns the mark), the live
        // value revalidates and refreshes the cache.
        // Card #290 — the topic accessor is the arm: the board topic's v2
        // hub in the browser (the transport's rows, one socket); this
        // file's own v1 liveQuery handle for the server render. The
        // slices are topic-agnostic — both arms feed them unchanged.
        () =>
          chatSlice({
            boardId: key,
            topic: (id) => boardTopicArm(id, (b) => topicLive(b), signal),
            signal,
          }),
        'board-chat-revalidate',
        'board-chat-open',
      );
      return {
        [Symbol.asyncIterator]: () => stream[Symbol.asyncIterator](),
        get cancelled() {
          return stream.cancelled;
        },
        cancel: () => {
          stream.cancel();
          signal.fire();
        },
      };
    },
    status: (id) => topicLive.status(id),
    newest: getBoardChatSnapshot,
    before: getBoardChatPage,
    send: postBoardMessage,
    edit: editBoardMessage,
    remove: deleteBoardMessage,
    seen: (id, list) =>
      stampBoardChatSeen(id, list.length > 0 ? +new Date(list[list.length - 1]!.created_at) : 0),
    deletesAs: () =>
      props.myWsRole
        ? { role: props.myWsRole, teamId: null }
        : props.myTeamAdmin
          ? { role: 'team_admin', teamId: props.myTeamAdmin.teamId }
          : null,
    indexKey: boardChatIndexKey,
    draftKey: (id) => `chat:${id}`,
    queueKind: CHAT_QUEUE_KIND,
    called: 'the board chat',
    shutOut: "can't see this board",
    onSent: (boardId, sent) => captureChatMessageSent({ boardId, ...sent }),
  };
}
