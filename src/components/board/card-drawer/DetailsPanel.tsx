// The card's Details tab: list, people, priority, tags, who made it and the
// description. Render-only: every signal stays with the drawer (props in,
// events out) so tab switches never reset a draft or an open editor.
import { For, Show } from 'solid-js';

import { Avatar } from '../../Avatar';
import { AssigneeAvatar, useAssigneeName } from '../AssigneeAvatar';
import { PriorityPill } from '../../PriorityPill';
import { TagChip } from '../../TagChip';
import { SmartTextarea } from '../SmartTextarea';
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
  pickerOpen: boolean;
  setPickerOpen: (open: boolean) => void;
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
  onBodyHover: (event: MouseEvent) => void;
}) {
  const assigneeName = useAssigneeName();
  return (
    <div
      data-scroll-area="card"
      class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-3"
    >
      {/* assignment block */}
      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="w-16 shrink-0 text-xs font-medium text-neutral-400">List</span>
          <Show
            when={props.canEdit && !props.card?.resolved_at}
            fallback={
              <span class="text-xs text-neutral-500 dark:text-neutral-300">
                {props.lists.find((list) => list.id === props.card?.list_id)?.name ?? '…'}
              </span>
            }
          >
            <select
              aria-label="List"
              class="max-w-48 py-1 text-xs"
              value={props.card?.list_id ?? ''}
              onChange={(event) => props.onMove(event.currentTarget.value)}
            >
              <For each={props.lists}>
                {(list) => (
                  <option value={list.id} selected={list.id === props.card?.list_id}>
                    {list.name}
                  </option>
                )}
              </For>
            </select>
          </Show>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="w-16 shrink-0 text-xs font-medium text-neutral-400">Assigned</span>
          <span class="flex -space-x-1.5">
            <For each={props.card?.assignees ?? []}>
              {(teamId) => (
                <Show
                  when={props.canEdit}
                  fallback={
                    <span class="rounded-full ring-1 ring-white dark:ring-neutral-900">
                      <AssigneeAvatar teamId={teamId} members={props.members} />
                    </span>
                  }
                >
                  <button
                    type="button"
                    title={`Unassign ${assigneeName(teamId, props.members)}`}
                    class="rounded-full ring-1 ring-white transition hover:opacity-60 dark:ring-neutral-900"
                    onClick={() =>
                      props.onUpdate({
                        assignees: (props.card?.assignees ?? []).filter((id) => id !== teamId),
                      })
                    }
                  >
                    <AssigneeAvatar teamId={teamId} members={props.members} />
                  </button>
                </Show>
              )}
            </For>
          </span>
          <Show when={props.canEdit}>
            <div data-assign-picker class="relative" onClick={(event) => event.stopPropagation()}>
              <button
                type="button"
                class="rounded-full border border-dashed border-neutral-300 px-2 py-0.5 text-[11px] font-medium text-neutral-500 hover:border-indigo-400 hover:text-indigo-600 dark:border-neutral-700 dark:hover:border-indigo-600"
                onClick={() => props.setPickerOpen(!props.pickerOpen)}
              >
                + Assign
              </button>
              <Show when={props.pickerOpen}>
                <div class="absolute left-0 top-full z-30 mt-1 max-h-56 w-56 overflow-y-auto rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
                  <For each={props.members}>
                    {(member) => {
                      const assigned = () =>
                        (props.card?.assignees ?? []).includes(member.person_id);
                      return (
                        <button
                          type="button"
                          class={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${
                            assigned()
                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                              : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                          }`}
                          onClick={() => {
                            const current = props.card?.assignees ?? [];
                            props.onUpdate({
                              assignees: assigned()
                                ? current.filter((id) => id !== member.person_id)
                                : [...current, member.person_id],
                            });
                          }}
                        >
                          <Avatar
                            src={member.avatar_url}
                            name={member.display_name}
                            email={member.email}
                            size="sm"
                          />
                          <span class="min-w-0 flex-1 truncate">
                            {member.display_name ?? member.email}
                          </span>
                          <Show when={assigned()}>✓</Show>
                        </button>
                      );
                    }}
                  </For>
                  <Show when={props.members.length === 0}>
                    <p class="px-2 py-1.5 text-xs text-neutral-400">No members yet</p>
                  </Show>
                </div>
              </Show>
            </div>
          </Show>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <span class="w-16 shrink-0 text-xs font-medium text-neutral-400">Priority</span>
          <Show
            when={props.canEdit}
            fallback={
              <Show
                when={props.card?.priority}
                fallback={<span class="text-xs text-neutral-400">None</span>}
              >
                {(priority) => <PriorityPill priority={priority()} />}
              </Show>
            }
          >
            <select
              aria-label="Priority"
              class="w-28 py-1 text-xs"
              value={props.card?.priority ?? ''}
              onChange={(event) =>
                props.onUpdate({
                  priority: (event.currentTarget.value || null) as string | null,
                })
              }
            >
              <option value="">None</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </Show>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <span class="w-16 shrink-0 text-xs font-medium text-neutral-400">Tags</span>
          <For each={props.card?.tags ?? []}>
            {(tag) => (
              <TagChip tagId={tag.id} fallbackName={tag.name} variant="drawer">
                <Show when={props.canEdit}>
                  <button
                    type="button"
                    class="text-sky-400 hover:text-sky-700 dark:hover:text-sky-100"
                    title={`Remove #${tag.name}`}
                    onClick={() =>
                      props.onUpdate({
                        tags: (props.card?.tags ?? []).filter((t) => t.id !== tag.id),
                      })
                    }
                  >
                    ×
                  </button>
                </Show>
              </TagChip>
            )}
          </For>
          <Show when={props.canEdit}>
            <TagInput
              workspaceTags={props.workspaceTags}
              workspaceId={props.workspaceId}
              onAdd={(tag) => {
                if (!(props.card?.tags ?? []).some((t) => t.id === tag.id))
                  props.onUpdate({ tags: [...(props.card?.tags ?? []), tag] });
              }}
            />
          </Show>
        </div>
        <CardLinksRow
          card={props.card}
          cards={props.cards}
          canEdit={props.canEdit}
          onMark={props.onMark}
        />
      </div>

      {/* provenance: who created the card and when */}
      <p class="text-[11px] text-neutral-400">
        Created by{' '}
        <span class="font-medium text-neutral-500 dark:text-neutral-300">
          {props.members.find((m) => m.person_id === props.card?.created_by)?.display_name ??
            'a former member'}
        </span>
        <Show when={props.card?.created_at}>
          {' '}
          ·{' '}
          {new Date(props.card!.created_at).toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
          })}
        </Show>
      </p>

      {/* description — saves on leaving the editor, or ⌘↵ */}
      <div
        class="flex flex-col gap-1.5"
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
        <div class="flex items-center justify-between">
          <label class="text-xs font-semibold uppercase tracking-wider text-neutral-400">
            Description
          </label>
          <Show
            when={!props.editingBody}
            fallback={
              <span class="flex gap-2 text-xs">
                <button
                  type="button"
                  class="rounded-md px-2 py-0.5 font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950"
                  // A press must not blur the editor first (that saves).
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => props.saveBody(true)}
                >
                  Save
                </button>
                <button
                  type="button"
                  class="rounded-md px-2 py-0.5 font-medium text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => props.cancelBody()}
                >
                  Cancel
                </button>
              </span>
            }
          >
            <Show when={props.canEdit}>
              <button
                type="button"
                class="rounded-md px-2 py-0.5 font-medium text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                data-start-edit="true"
                onClick={props.startEditing}
              >
                {props.card?.description ? 'Edit' : 'Add description'}
              </button>
            </Show>
          </Show>
        </div>
        <Show when={props.editingBody && props.bodyConflict}>
          <p role="alert" class="rounded-lg bg-orb-warning-tint p-2 text-sm text-orb-text">
            Someone else changed the description while you were editing. Save replaces theirs;
            Cancel keeps it.
          </p>
        </Show>
        <Show
          when={!props.editingBody}
          fallback={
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
              placeholder={
                'Describe the task — **markdown**, image links, #12 references, @name mentions'
              }
            />
          }
        >
          <Show
            when={props.card?.description}
            fallback={
              <p class="rounded-lg border border-dashed border-neutral-200 p-3 text-sm text-neutral-400 dark:border-neutral-700">
                No description yet — that's the full task: markdown, images, video links, #12
                citations.
              </p>
            }
          >
            <div
              // markdown-rendered card body; clicks on #citations open that card
              class="prose-card text-sm leading-relaxed"
              onClick={props.onBodyClick}
              onMouseOver={props.onBodyHover}
              // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify) and re-whitelists iframe hosts
              innerHTML={renderMarkdown(props.card?.description ?? '', props.markdownContext())}
            />
          </Show>
        </Show>
      </div>
      <Show when={props.card?.number ? props.card.id : null}>
        {(id) => <AgentNotes subject={{ card_id: id() }} canEdit={props.canEdit} />}
      </Show>
    </div>
  );
}
