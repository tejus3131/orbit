// A message or comment being changed, where it stands: its words, and its
// files. What is taken out or added counts when it is saved.
import { untrack } from 'solid-js';

import type { CardView, CrossCard } from '../../lib/boards';
import type { FileRef } from '../../lib/file-refs';
import type { FilePlace } from '../../lib/files';
import type { Member, TeamView } from '../../lib/workspaces';
import { SendButton } from '../editor/SendButton';
import { AddFilesButton, FileTray } from '../files/AddFiles';
import { createUploads } from '../files/uploads';
import { Button } from '../ui/Button';
import { showWhole } from './message-parts';
import { SmartTextarea } from './SmartTextarea';

export function MessageEdit(props: {
  what: 'message' | 'comment';
  /** The ones it has now. */
  files: FileRef[];
  filesTo: FilePlace;
  draft: string;
  setDraft: (draft: string) => void;
  /** False when it was not taken, such as offline. */
  save: (files: FileRef[]) => boolean;
  cancel: () => void;
  mine: boolean;
  members: Member[];
  teams: TeamView[];
  cards: CardView[];
  workspaceTags: { id: string; name: string }[];
  workspaceId: string;
  crossCards: CrossCard[];
  workspaceBoards?: { id: string; name: string }[];
  board?: { id: string; name: string };
}) {
  const uploads = createUploads(
    () => props.filesTo,
    untrack(() => props.files),
  );
  const save = () => {
    if (!uploads.busy() && props.save(uploads.refs())) uploads.clear();
  };
  return (
    <form
      ref={(el) => {
        uploads.listen(el);
        showWhole(el);
      }}
      class={['mt-0.5 w-full', { 'text-left': props.mine }]}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <FileTray uploads={uploads} label={`Files of this ${props.what}`} />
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
        autofocus
        onSend={save}
        placeholder={`Edit ${props.what}`}
        actions={
          <>
            <AddFilesButton uploads={uploads} />
            <Button variant="ghost" size="sm" onClick={() => props.cancel()}>
              Cancel
            </Button>
            <SendButton
              label="Save"
              disabled={uploads.busy() || (!props.draft.trim() && uploads.list().length === 0)}
            />
          </>
        }
      />
    </form>
  );
}
