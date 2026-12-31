// Extracted from BoardChat (card #137): the composer — the send form,
// plus its offline and view-only faces. Render-only: the draft signal
// and the post op stay with the panel (props in, events out).
import { OfflineComposer } from '../../OfflineNote';
import { Show } from 'solid-js';

import { useOffline } from '../../../lib/use-offline';
import { SmartTextarea } from '../SmartTextarea';
import { ReplyTo } from '../message-reply';
import type { BoardMessageRow, CardView, CrossCard } from '../../../lib/boards';
import { SendButton } from '../../editor/SendButton';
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
            <p class="text-center text-orb-sm text-orb-text-2">
              View only — ask an admin for write access to chat.
            </p>
          }
        >
          <OfflineComposer what="chatting" />
        </Show>
      }
    >
      <form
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
          rows={1}
          sendOnEnter
          onSend={() => props.post()}
          placeholder={`Message ${props.boardName}`}
          actions={<SendButton label="Send" disabled={!props.draft.trim()} />}
        />
      </form>
    </Show>
  );
}
