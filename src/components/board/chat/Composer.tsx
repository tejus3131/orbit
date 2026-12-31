// Extracted from BoardChat (card #137): the composer — the send form,
// plus its offline and view-only faces. Render-only: the draft signal
// and the post op stay with the panel (props in, events out).
import { OfflineComposer } from '../../OfflineNote';
import { Show } from 'solid-js';

import { useOffline } from '../../../lib/use-offline';
import { SmartTextarea } from '../SmartTextarea';
import { ReplyTo } from '../message-reply';
import { Button } from '../../ui/Button';
import type { BoardMessageRow, CardView, CrossCard } from '../../../lib/boards';
import type { Member, TeamView } from '../../../lib/workspaces';

export function Composer(props: {
  canEdit: boolean;
  members: Member[];
  teams: TeamView[];
  cards: CardView[];
  crossCards: CrossCard[];
  workspaceTags: { id: string; name: string }[];
  /** The board's workspace — the composer's # menu reads the tag
   *  vocabulary from the entity store when it's present (#136). */
  workspaceId: string;
  workspaceBoards?: { id: string; name: string }[];
  boardId: string;
  boardName: string;
  draft: string;
  setDraft: (draft: string) => void;
  post: () => void;
  /** The message being answered, and the loaded ones. */
  answering: BoardMessageRow | null;
  messages: BoardMessageRow[];
  dropReply: () => void;
  myId: string | null;
}) {
  const offline = useOffline();
  return (
    <Show
      when={props.canEdit}
      fallback={
        <Show
          when={offline()}
          fallback={
            <p class="text-center text-xs text-orb-text-3">
              View only — ask an admin for write access to chat.
            </p>
          }
        >
          <OfflineComposer what="chatting" />
        </Show>
      }
    >
      <form
        class="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          props.post();
        }}
      >
        <ReplyTo
          row={props.answering}
          what="message"
          rows={props.messages}
          myId={props.myId}
          members={props.members}
          teams={props.teams}
          onDrop={props.dropReply}
        />
        <SmartTextarea
          value={props.draft}
          onInput={props.setDraft}
          members={props.members}
          teams={props.teams}
          cards={props.cards}
          workspaceTags={props.workspaceTags}
          workspaceId={props.workspaceId}
          crossCards={props.crossCards}
          workspaceBoards={props.workspaceBoards}
          boardName={props.boardName}
          board={{ id: props.boardId, name: props.boardName }}
          rows={2}
          sendOnEnter
          onSend={() => props.post()}
          placeholder="Message the board… @ to mention, # to cite a card or tag"
        />
        <div class="flex items-center justify-between">
          <span class="text-orb-xs text-orb-text-3">
            <kbd class="rounded border border-orb-line-2 px-1">Enter</kbd> to send ·
            <span class="font-semibold">#</span> cite
          </span>
          <Button type="submit" size="sm" disabled={!props.draft.trim()}>
            Send
          </Button>
        </div>
      </form>
    </Show>
  );
}
