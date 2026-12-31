// A new card with everything on it, made in one go. What is typed is kept per
// board for this tab, so closing the form by accident loses nothing.
import { For, Show, createSignal, onCleanup, untrack } from 'solid-js';

import type { NewCardExtra } from '../../lib/board-ops';
import type { CardView, CrossCard, ListRow } from '../../lib/boards';
import { linkKey } from '../../lib/card-links';
import { track } from '../../lib/telemetry';
import type { Member, TeamView } from '../../lib/workspaces';
import { TagChip } from '../TagChip';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { AssignPicker } from './AssignPicker';
import { LinkChip } from './CardMarks';
import { SmartTextarea } from './SmartTextarea';
import { TagInput } from './TagInput';

type Draft = Required<NewCardExtra> & { listId: string; title: string };

const PRIORITIES = [
  { value: '', label: 'None' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];
const EMPTY: Draft = {
  listId: '',
  title: '',
  description: '',
  priority: '',
  tags: [],
  assignees: [],
  links: [],
};
const LABEL = 'w-16 shrink-0 text-orb-xs font-medium text-orb-text-2';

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
  const [picking, setPicking] = createSignal(false);
  const [link, setLink] = createSignal('');
  const [problem, setProblem] = createSignal<string | null>(null);
  let typedLink = '';
  let sent = false;

  const change = (patch: Partial<Draft>) => {
    now = { ...now, ...patch };
    setDraft(now);
    keepDraft(boardId, now);
  };
  const typeLink = (text: string) => {
    typedLink = text;
    setLink(text);
    setProblem(null);
  };
  // The list a draft was for may be gone.
  const listId = () =>
    (props.lists.find((list) => list.id === draft().listId) ?? props.lists[0])?.id ?? '';

  /** Take the typed address in. False when it cannot be a link here. */
  const addLink = (): boolean => {
    const url = typedLink.trim();
    if (!url) return true;
    const key = linkKey(url);
    const other = props.cards.find(
      (card) => !card.resolved_at && card.links?.some((entry) => entry.key === key),
    );
    if (!key) setProblem('Paste a web address that starts with https://');
    else if (other) setProblem(`This link is already on #${other.number} “${other.title}”.`);
    else {
      if (!now.links.some((entry) => linkKey(entry) === key))
        change({ links: [...now.links, url] });
      typeLink('');
      return true;
    }
    return false;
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
    if (sent || !props.canEdit || !title || !listId() || !addLink()) return;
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
        onClick={(event) => {
          if (!event.target.closest('[data-assign-picker]')) setPicking(false);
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
        <div class="grid grid-cols-2 gap-orb-3">
          <Field label="List">
            <Select
              value={listId()}
              options={props.lists.map((list) => ({ value: list.id, label: list.name }))}
              onChange={(value) => change({ listId: value })}
            />
          </Field>
          <Field label="Priority">
            <Select
              value={draft().priority}
              options={PRIORITIES}
              onChange={(priority) => change({ priority })}
            />
          </Field>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class={LABEL}>Assigned</span>
          <AssignPicker
            assignees={draft().assignees}
            members={props.members}
            canEdit
            open={picking()}
            setOpen={setPicking}
            onChange={(assignees) => change({ assignees })}
          />
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class={LABEL}>Tags</span>
          <For each={draft().tags}>
            {(tag) => (
              <TagChip tagId={tag.id} fallbackName={tag.name} variant="drawer">
                <button
                  type="button"
                  class="text-orb-text-3 hover:text-orb-text"
                  aria-label={`Remove #${tag.name}`}
                  onClick={() => change({ tags: now.tags.filter((t) => t.id !== tag.id) })}
                >
                  ×
                </button>
              </TagChip>
            )}
          </For>
          <TagInput
            workspaceTags={props.workspaceTags}
            workspaceId={props.workspaceId}
            onAdd={({ id, name }) => {
              if (!now.tags.some((t) => t.id === id)) change({ tags: [...now.tags, { id, name }] });
            }}
          />
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class={LABEL}>Links</span>
          <For each={draft().links}>
            {(url) => (
              <LinkChip link={{ url, key: linkKey(url) ?? url }}>
                <button
                  type="button"
                  class="text-orb-text-3 hover:text-orb-text"
                  aria-label={`Remove link ${url}`}
                  onClick={() => change({ links: now.links.filter((other) => other !== url) })}
                >
                  ×
                </button>
              </LinkChip>
            )}
          </For>
          <span class="min-w-40 flex-1">
            <Input
              inputmode="url"
              autocomplete="off"
              aria-label="Link address"
              placeholder="https://…"
              invalid={!!problem()}
              value={link()}
              onInput={typeLink}
              onBlur={() => void addLink()}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.metaKey || event.ctrlKey) return;
                event.preventDefault();
                addLink();
              }}
            />
          </span>
          <Show when={problem()}>
            <p role="alert" class="w-full text-orb-xs text-orb-danger">
              {problem()}
            </p>
          </Show>
        </div>
        <div>
          <span class="mb-1 block text-orb-xs font-medium text-orb-text-2">Description</span>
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
