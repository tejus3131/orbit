// Extracted from BoardChat (card #137): the composer — the send form,
// plus its offline and view-only faces. Render-only: the draft signal
// and the post op stay with the panel (props in, events out).
import { OfflineComposer } from '../../OfflineNote';
import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';

import { useOffline } from '../../../lib/use-offline';
import { SmartTextarea } from '../SmartTextarea';
import { ReplyTo } from '../message-reply';
import type { BoardMessageRow, CardView, CrossCard } from '../../../lib/boards';
import type { FileRef } from '../../../lib/file-refs';
import type { FilePlace } from '../../../lib/files';
import { SendButton } from '../../editor/SendButton';
import { AddFilesButton, FileTray } from '../../files/AddFiles';
import { createUploads } from '../../files/uploads';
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
  /** Where the files of a message go. */
  filesTo: FilePlace;
  /** The board the # menu starts with; a direct message has none. */
  board?: { id: string; name: string };
  /** "Message ___" */
  to: string;
  /** Why there is no box, for somebody who may only read. */
  readOnly?: JSX.Element;
  draft: string;
  setDraft: (draft: string) => void;
  post: (files?: FileRef[]) => boolean;
  /** The message being answered, and the loaded ones. */
  answering: BoardMessageRow | null;
  messages: BoardMessageRow[];
  dropReply: () => void;
  myId: string | null;
}) {
  const offline = useOffline();
  const uploads = createUploads(() => props.filesTo);
  const send = () => {
    if (!uploads.busy() && props.post(uploads.refs())) uploads.clear();
  };
  return (
    <Show
      when={props.canEdit}
      fallback={
        <Show
          when={offline()}
          fallback={
            props.readOnly ?? (
              <p class="text-center text-orb-sm text-orb-text-2">
                View only — ask an admin for write access to chat.
              </p>
            )
          }
        >
          <OfflineComposer what="chatting" />
        </Show>
      }
    >
      <form
        ref={(el) => uploads.listen(el)}
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <FileTray uploads={uploads} />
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
          boardName={props.board?.name}
          board={props.board}
          rows={1}
          sendOnEnter
          onSend={send}
          placeholder={`Message ${props.to}`}
          actions={
            <>
              <AddFilesButton uploads={uploads} />
              <SendButton
                label="Send"
                disabled={uploads.busy() || (!props.draft.trim() && uploads.list().length === 0)}
              />
            </>
          }
        />
      </form>
    </Show>
  );
}
