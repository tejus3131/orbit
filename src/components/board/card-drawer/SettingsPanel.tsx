// Extracted from CardDrawer (card #137): the settings tab — title,
// assignees, priority, tags, provenance, the description editor, and the
// activity timeline. Render-only: every signal/engine stays with the
// drawer (props in, events out) so tab switches never reset a draft or
// an open editor.
import { For, Show } from 'solid-js';

import { Avatar } from '../../Avatar';
import { PriorityPill } from '../../PriorityPill';
import { TagChip } from '../../TagChip';
import { SmartTextarea } from '../SmartTextarea';
import { TagInput } from '../TagInput';
import { useOffline } from '../../../lib/use-offline';
import { renderMarkdown, type MarkdownContext } from '../../../lib/markdown';
import { createWindowList } from '../../../lib/create-window-list';
import type { CardEventRow, CardView, CrossCard } from '../../../lib/boards';
import type { Member, TeamView } from '../../../lib/workspaces';
import type { CardDrawerProps } from './types';
import { TimelineRow } from './timeline-text';

export function SettingsPanel(props: {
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
  titleDraft: string;
  setTitleDraft: (title: string) => void;
  saveTitle: () => void;
  pickerOpen: boolean;
  setPickerOpen: (open: boolean) => void;
  editingBody: boolean;
  setEditingBody: (editing: boolean) => void;
  startEditing: () => void;
  saveBody: () => void;
  bodyDraft: string;
  setBodyDraft: (body: string) => void;
  onUpdate: CardDrawerProps['onUpdate'];
  events: CardEventRow[];
  timelineRows: CardEventRow[];
  /** #225 — the drawer page holds the newest 100 trail rows; older
   *  pages load on demand (the comments' "Load earlier" shape). */
  loadingEarlier: boolean;
  noMoreEarlier: boolean;
  loadEarlier: () => Promise<void>;
  /** #260 — offline and this card's activity page was never delivered
   *  (live or saved): the placeholder says "needs a connection" instead
   *  of pretending the card has no history. */
  activityNeedsConnection: boolean;
  markdownContext: () => MarkdownContext;
  onBodyClick: (event: MouseEvent) => void;
  onBodyHover: (event: MouseEvent) => void;
}) {
  // Older trail pages are server reads — hidden offline, like the
  // chat's "Load earlier" (nothing that can't be done stays silent).
  const offline = useOffline();

  // Windowed timeline (card #139, perf rule 10): a card with a long
  // activity trail (older pages loaded) paints a window around the
  // scroll position. This panel div IS the scroller — the window math
  // subtracts the list's own offset (title, description above), so the
  // window opens on the rows the reader is actually looking at.
  let scrollerEl: HTMLDivElement | null = null;
  let trailEl: HTMLOListElement | null = null;
  const trail = createWindowList({
    rows: () => props.timelineRows,
    viewport: () => scrollerEl,
    list: () => trailEl,
    estimate: 28,
    gap: 4, // gap-1
    rowSelector: '[data-timeline-row]',
  });
  return (
    <div
      ref={(el) => (scrollerEl = el)}
      onScroll={trail.onScroll}
      class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-3"
    >
      {/* title — the card's name is edited here, not in the header */}
      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-neutral-400">Title</span>
        <Show
          when={props.canEdit}
          fallback={
            <span class="rounded-lg border border-neutral-200 px-3 py-1.5 text-sm text-neutral-700 dark:border-neutral-700 dark:text-neutral-300">
              {props.card?.title ?? '…'}
            </span>
          }
        >
          <input
            value={props.titleDraft}
            class="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm font-semibold text-neutral-900 focus:border-indigo-400 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-white"
            onInput={(event) => props.setTitleDraft(event.currentTarget.value)}
            onBlur={() => props.saveTitle()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </Show>
      </div>
      {/* assignment block */}
      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="w-16 shrink-0 text-xs font-medium text-neutral-400">Assigned</span>
          <span class="flex -space-x-1.5">
            <For each={props.card?.assignees ?? []}>
              {(userId) => {
                const member = () => props.members.find((m) => m.user_id === userId);
                return (
                  <Show
                    when={props.canEdit}
                    fallback={
                      <span class="rounded-full ring-1 ring-white dark:ring-neutral-900">
                        <Avatar
                          src={member()?.avatar_url}
                          name={member()?.display_name}
                          email={member()?.email}
                          size="sm"
                        />
                      </span>
                    }
                  >
                    <button
                      type="button"
                      title={`Unassign ${member()?.display_name ?? userId}`}
                      class="rounded-full ring-1 ring-white transition hover:opacity-60 dark:ring-neutral-900"
                      onClick={() =>
                        props.onUpdate({
                          assignees: (props.card?.assignees ?? []).filter((id) => id !== userId),
                        })
                      }
                    >
                      <Avatar
                        src={member()?.avatar_url}
                        name={member()?.display_name}
                        email={member()?.email}
                        size="sm"
                      />
                    </button>
                  </Show>
                );
              }}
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
                      const assigned = () => (props.card?.assignees ?? []).includes(member.user_id);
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
                                ? current.filter((id) => id !== member.user_id)
                                : [...current, member.user_id],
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
      </div>

      {/* provenance: who created the card and when */}
      <p class="text-[11px] text-neutral-400">
        Created by{' '}
        <span class="font-medium text-neutral-500 dark:text-neutral-300">
          {props.members.find((m) => m.user_id === props.card?.created_by)?.display_name ??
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

      {/* description */}
      <div class="flex flex-col gap-1.5">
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
                  onClick={() => props.saveBody()}
                >
                  Save
                </button>
                <button
                  type="button"
                  class="rounded-md px-2 py-0.5 font-medium text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onClick={() => props.setEditingBody(false)}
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
                onClick={props.startEditing}
              >
                {props.card?.description ? 'Edit' : 'Add description'}
              </button>
            </Show>
          </Show>
        </div>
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
              onSend={() => props.saveBody()}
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

      {/* ── activity timeline: every change, by whom ───────────────── */}
      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-medium text-neutral-400">Activity</span>
        <Show
          when={props.events.length > 0}
          fallback={
            <Show
              when={props.activityNeedsConnection}
              fallback={
                <p class="text-xs text-neutral-400">
                  Everything that happens to this card — moves, renames, tags, assignments — lands
                  here.
                </p>
              }
            >
              {/* #260: never loaded on this device + offline ≠ "nothing
                  has happened" — the history may exist; the device just
                  can't reach it. */}
              <p class="text-xs text-neutral-400">
                Activity needs a connection — it isn’t saved on this device yet.
              </p>
            </Show>
          }
        >
          {/* #225 — the trail reads oldest→newest, so older pages go on
              top; the button hides once the trail ran out. */}
          <div class="flex items-center gap-2">
            <Show when={!props.loadingEarlier && !props.noMoreEarlier && !offline()}>
              <button
                type="button"
                class="text-[11px] font-medium text-indigo-500 hover:text-indigo-600 dark:text-indigo-400"
                onClick={() => void props.loadEarlier()}
              >
                ↑ Load earlier
              </button>
            </Show>
            <Show when={props.loadingEarlier}>
              <span class="text-[11px] text-neutral-400">Loading…</span>
            </Show>
          </div>
          <ol
            ref={(el) => {
              trailEl = el;
            }}
            class="orb-timeline flex flex-col gap-1 border-l border-neutral-200 pl-3 dark:border-neutral-700"
            onClick={props.onBodyClick}
            onMouseOver={props.onBodyHover}
          >
            {/* Windowed rendering (card #139): long trails render a
                window around the scroll position; the spacers stand in
                for the off-window rows so the scroll geometry stays
                honest. */}
            <Show when={trail.rendered().start > 0}>
              <li
                aria-hidden="true"
                class="shrink-0"
                style={{ height: `${trail.rendered().start * 28}px` }}
              />
            </Show>
            <For each={trail.rendered().slice}>{(row) => <TimelineRow row={row} />}</For>
            <Show when={trail.rendered().end < props.timelineRows.length}>
              <li
                aria-hidden="true"
                class="shrink-0"
                style={{ height: `${(props.timelineRows.length - trail.rendered().end) * 28}px` }}
              />
            </Show>
          </ol>
        </Show>
      </div>
    </div>
  );
}
