// A new card with everything on it, made in one go. What is typed is kept per
// board for this tab, so closing the form by accident loses nothing.
import { createSignal, onCleanup, untrack } from 'solid-js';

import type { NewCardExtra } from '../../lib/board-ops';
import type { CardView, CrossCard, ListRow } from '../../lib/boards';
import { linkKey } from '../../lib/card-links';
import { track } from '../../lib/telemetry';
import type { Member, TeamView } from '../../lib/workspaces';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input } from '../ui/Input';
import { Property, PropertyList } from '../ui/Property';
import { Select } from '../ui/Select';
import { AssignPicker } from './AssignPicker';
import { LinkPicker, linkProblem } from './LinkPicker';
import { PrioritySelect } from './PrioritySelect';
import { SmartTextarea } from './SmartTextarea';
import { TagInput } from './TagInput';

type Draft = Required<NewCardExtra> & { listId: string; title: string };

const EMPTY: Draft = {
  listId: '',
  title: '',
  description: '',
  priority: '',
  tags: [],
  assignees: [],
  links: [],
};

const draftKey = (boardId: string) => `orb-draft:new-card:${boardId}`;

function readDraft(boardId: string): Draft {
  try {
    return { ...EMPTY, ...JSON.parse(sessionStorage.getItem(draftKey(boardId)) ?? '{}') };
  } catch {
    return EMPTY;
  }
}

function keepDraft(boardId: string, draft: Draft | null): void {
  try {
    if (draft) sessionStorage.setItem(draftKey(boardId), JSON.stringify(draft));
    else sessionStorage.removeItem(draftKey(boardId));
  } catch {
    // blocked storage: the draft lasts while the form is open
  }
}

export function NewCardDialog(props: {
  board: { id: string; name: string };
  workspaceId: string;
  lists: ListRow[];
  /** The list to start on, over the one a draft was for. */
  listId?: string;
  cards: CardView[];
  crossCards: CrossCard[];
  workspaceBoards: { id: string; name: string }[];
  workspaceTags: { id: string; name: string }[];
  members: Member[];
  teams: TeamView[];
  canEdit: boolean;
  onAdd: (listId: string, title: string, extra: NewCardExtra) => void;
  onClose: () => void;
}) {
  // One form is for one board, for as long as it is open.
  const boardId = untrack(() => props.board.id);
  // The plain value beside the signal: a signal write lags the keystroke, and
  // Enter right after typing must send what was typed.
  let now = untrack(() => {
    const kept = readDraft(boardId);
    return props.listId ? { ...kept, listId: props.listId } : kept;
  });
  const [draft, setDraft] = createSignal(now);
  /** The address last typed was refused: the next press says so instead of
   *  leaving it out unseen. */
  let linkRefused = false;
  let sent = false;

  const change = (patch: Partial<Draft>) => {
    now = { ...now, ...patch };
    setDraft(now);
    keepDraft(boardId, now);
  };
  // The list a draft was for may be gone.
  const listId = () =>
    (props.lists.find((list) => list.id === draft().listId) ?? props.lists[0])?.id ?? '';

  const addLink = (url: string): string | null => {
    const problem = linkProblem(url, props.cards);
    linkRefused = problem !== null;
    if (!problem) change({ links: [...now.links, url] });
    return problem;
  };

  // How often a card is started and left, and how long one takes.
  const openedAt = Date.now();
  onCleanup(() =>
    track('card_form_closed', {
      sent,
      had_text: Boolean(now.title.trim() || now.description.trim()),
      seconds: Math.round((Date.now() - openedAt) / 1000),
    }),
  );

  const add = () => {
    const title = now.title.trim();
    if (sent || !props.canEdit || !title || !listId()) return;
    if (linkRefused) {
      linkRefused = false;
      return;
    }
    sent = true;
    keepDraft(boardId, null);
    const { description, priority, tags, assignees, links } = now;
    props.onAdd(listId(), title, { description, priority, tags, assignees, links });
    props.onClose();
  };

  return (
    <Dialog
      open
      size="md"
      title="New card"
      onClose={() => props.onClose()}
      actions={
        <>
          <Button variant="ghost" onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Button disabled={!props.canEdit || !draft().title.trim()} onClick={add}>
            Add card
          </Button>
        </>
      }
    >
      <div
        class="flex flex-col gap-orb-3"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            add();
          }
        }}
      >
        <Field label="Title">
          <Input
            name="title"
            autofocus
            maxlength={200}
            autocomplete="off"
            value={draft().title}
            onInput={(title) => change({ title })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.isComposing || event.metaKey || event.ctrlKey)
                return;
              event.preventDefault();
              add();
            }}
          />
        </Field>
        <PropertyList>
          <Property label="List">
            <Select
              quiet
              aria-label="List"
              value={listId()}
              options={props.lists.map((list) => ({ value: list.id, label: list.name }))}
              onChange={(value) => change({ listId: value })}
            />
          </Property>
          <Property label="Assigned">
            <AssignPicker
              assignees={draft().assignees}
              members={props.members}
              canEdit
              onChange={(assignees) => change({ assignees })}
            />
          </Property>
          <Property label="Priority">
            <PrioritySelect
              value={draft().priority}
              canEdit
              onChange={(priority) => change({ priority })}
            />
          </Property>
          <Property label="Tags">
            <TagInput
              tags={draft().tags}
              workspaceTags={props.workspaceTags}
              workspaceId={props.workspaceId}
              canEdit
              onChange={(tags) => change({ tags })}
            />
          </Property>
          <Property label="Links">
            <LinkPicker
              links={draft().links.map((url) => ({ url, key: linkKey(url) ?? url }))}
              canEdit
              onAdd={addLink}
              onRemove={(url) => change({ links: now.links.filter((other) => other !== url) })}
            />
          </Property>
        </PropertyList>
        <div>
          <span class="mb-1 block text-orb-sm font-medium text-orb-text-2">Description</span>
          <SmartTextarea
            value={draft().description}
            onInput={(description) => change({ description })}
            members={props.members}
            teams={props.teams}
            cards={props.cards}
            crossCards={props.crossCards}
            workspaceTags={props.workspaceTags}
            workspaceId={props.workspaceId}
            workspaceBoards={props.workspaceBoards}
            boardName={props.board.name}
            board={props.board}
            rows={5}
            placeholder="What needs doing? **Markdown**, @name and #card work here"
          />
        </div>
      </div>
    </Dialog>
  );
}
