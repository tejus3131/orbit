// The card's Details tab: list, people, priority, tags, who made it and the
// description. Render-only: every signal stays with the drawer (props in,
// events out) so tab switches never reset a draft or an open editor.
import { Show } from 'solid-js';

import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { Property, PropertyList } from '../../ui/Property';
import { SectionTitle } from '../../ui/SectionTitle';
import { Select } from '../../ui/Select';
import { SmartTextarea } from '../SmartTextarea';
import { AssignPicker } from '../AssignPicker';
import { PrioritySelect } from '../PrioritySelect';
import { TagInput } from '../TagInput';
import { renderMarkdown, type MarkdownContext } from '../../../lib/markdown';
import type { CardView, CrossCard, ListRow } from '../../../lib/boards';
import type { Member, TeamView } from '../../../lib/workspaces';
import { AgentNotes } from '../AgentNotes';
import { CardLinksRow } from './CardLinksRow';
import type { CardMark } from '../../../lib/card-links';
import type { CardDrawerProps } from './types';

export function DetailsPanel(props: {
  card: CardView | undefined;
  canEdit: boolean;
  members: Member[];
  teams: TeamView[];
  cards: CardView[];
  crossCards: CrossCard[];
  workspaceBoards?: { id: string; name: string }[];
  boardName: string;
  workspaceId: string;
  workspaceTags: { id: string; name: string }[];
  lists: ListRow[];
  onMove: (listId: string) => void;
  editingBody: boolean;
  startEditing: () => void;
  /** `explicit` is a Save press or ⌘↵: it may replace a teammate's text. */
  saveBody: (explicit?: boolean) => void;
  cancelBody: () => void;
  /** Someone else changed the description during this edit. */
  bodyConflict: boolean;
  bodyDraft: string;
  setBodyDraft: (body: string) => void;
  onUpdate: (patch: Parameters<CardDrawerProps['onUpdate']>[1]) => void;
  onMark: (change: CardMark) => void;
  markdownContext: () => MarkdownContext;
  onBodyClick: (event: MouseEvent) => void;
}) {
  const editDescription = () => (
    <Button variant="ghost" size="sm" data-start-edit="true" onClick={props.startEditing}>
      Edit
    </Button>
  );
  return (
    <div
      data-scroll-area="card"
      class="flex min-h-0 flex-1 flex-col gap-orb-5 overflow-y-auto p-orb-4"
    >
      {/* Names here open the same hover card as in text. */}
      <div onClick={props.onBodyClick}>
        <PropertyList>
          <Property label="List">
            <Show
              when={props.canEdit && !props.card?.resolved_at}
              fallback={props.lists.find((list) => list.id === props.card?.list_id)?.name ?? '…'}
            >
              <Select
                quiet
                aria-label="List"
                value={props.card?.list_id ?? ''}
                options={props.lists.map((list) => ({ value: list.id, label: list.name }))}
                onChange={props.onMove}
              />
            </Show>
          </Property>
          <Property label="Assigned">
            <AssignPicker
              links
              assignees={props.card?.assignees ?? []}
              members={props.members}
              canEdit={props.canEdit}
              onChange={(assignees) => props.onUpdate({ assignees })}
            />
          </Property>
          <Property label="Priority">
            <PrioritySelect
              value={props.card?.priority ?? ''}
              canEdit={props.canEdit}
              onChange={(priority) => props.onUpdate({ priority: priority || null })}
            />
          </Property>
          <Property label="Tags">
            <TagInput
              links
              tags={props.card?.tags ?? []}
              workspaceTags={props.workspaceTags}
              workspaceId={props.workspaceId}
              canEdit={props.canEdit}
              onChange={(tags) => props.onUpdate({ tags })}
            />
          </Property>
          <CardLinksRow
            card={props.card}
            cards={props.cards}
            canEdit={props.canEdit}
            onMark={props.onMark}
          />
        </PropertyList>
      </div>

      {/* description — saves on leaving the editor, or ⌘↵ */}
      <section
        onFocusOut={(event) => {
          // Opening the editor removes the focused Edit button, which also
          // fires focusout; that is not leaving the editor.
          if (!props.editingBody || (event.target as HTMLElement).dataset.startEdit) return;
          // Switching apps fires focusout but the editor keeps the focus.
          if (document.activeElement === event.target) return;
          const next = event.relatedTarget as Node | null;
          if (!next || !event.currentTarget.contains(next)) props.saveBody();
        }}
      >
        <Show
          when={props.editingBody || props.card?.description || !props.canEdit}
          fallback={
            <span class="-ml-orb-2 block">
              <Button variant="ghost" data-start-edit="true" onClick={props.startEditing}>
                <Icon name="plus" />
                Add a description
              </Button>
            </span>
          }
        >
          <SectionTitle
            actions={<Show when={props.canEdit && !props.editingBody}>{editDescription()}</Show>}
          >
            Description
          </SectionTitle>
          <Show
            when={props.editingBody}
            fallback={
              <Show
                when={props.card?.description}
                fallback={<p class="text-orb-md text-orb-text-2">No description</p>}
              >
                <div
                  // markdown-rendered card body; clicks on #citations open that card
                  class="prose-card text-orb-base"
                  onClick={props.onBodyClick}
                  // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify) and re-whitelists iframe hosts
                  innerHTML={renderMarkdown(props.card?.description ?? '', props.markdownContext())}
                />
              </Show>
            }
          >
            <Show when={props.bodyConflict}>
              <p
                role="alert"
                class="mb-orb-2 rounded-orb-sm bg-orb-warning-tint p-orb-2 text-orb-sm text-orb-text"
              >
                Someone else changed the description while you were editing. Save replaces theirs;
                Cancel keeps it.
              </p>
            </Show>
            <SmartTextarea
              value={props.bodyDraft}
              onInput={props.setBodyDraft}
              members={props.members}
              teams={props.teams}
              cards={props.cards}
              workspaceTags={props.workspaceTags}
              workspaceId={props.workspaceId}
              crossCards={props.crossCards}
              workspaceBoards={props.workspaceBoards}
              boardName={props.boardName}
              board={{ id: props.card?.board_id ?? '', name: props.boardName }}
              rows={8}
              onSend={() => props.saveBody(true)}
              autofocus
              label="Description"
              placeholder="What needs doing?"
              actions={
                <>
                  <Button variant="ghost" size="sm" onClick={() => props.cancelBody()}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={() => props.saveBody(true)}>
                    Save
                  </Button>
                </>
              }
            />
            {/* A press must not blur the editor first (that saves). */}
            <div
              class="flex justify-end gap-orb-2 pt-orb-2"
              onMouseDown={(event) => event.preventDefault()}
            >
              <Button variant="ghost" size="sm" onClick={() => props.cancelBody()}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => props.saveBody(true)}>
                Save
              </Button>
            </div>
          </Show>
        </Show>
      </section>

      <Show when={props.card?.number ? props.card.id : null}>
        {(id) => <AgentNotes subject={{ card_id: id() }} canEdit={props.canEdit} />}
      </Show>

      <p class="text-orb-sm text-orb-text-3">
        Created by{' '}
        {props.members.find((m) => m.person_id === props.card?.created_by)?.display_name ??
          'a former member'}
        <Show when={props.card?.created_at}>
          {' on '}
          {new Date(props.card!.created_at).toLocaleDateString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          })}
        </Show>
      </p>
    </div>
  );
}
