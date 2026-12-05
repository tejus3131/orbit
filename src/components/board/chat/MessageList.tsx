// Extracted from BoardChat (card #137): the message list — bubbles,
// tombstones, the inline editor, and the pending/affordance markers.
// Render-only: every signal/engine stays with the panel (props in,
// events out) so the list never owns state a re-render would reset.
import { OfflineNote } from '../../OfflineNote';
import { For, Show } from 'solid-js';

import { useOffline } from '../../../lib/use-offline';
import { Avatar } from '../../Avatar';
import { PendingBadge } from '../../PendingBadge';
import { SmartTextarea } from '../SmartTextarea';
import { tombstoneLine } from '../lines';
import { chatRowKey } from '../../../lib/chat-rows';
import { renderMarkdown, type MarkdownContext } from '../../../lib/markdown';
import { createWindowList } from '../../../lib/create-window-list';
import type { CardView, CrossCard } from '../../../lib/boards';
import type { Member, TeamView } from '../../../lib/workspaces';
import type { Engine } from '../../../lib/sync';
import type { ChatSnapshot } from './types';

export function MessageList(props: {
  engine: Engine<ChatSnapshot>;
  /** The merged list (#225): the live slice's newest window plus any
   *  loaded older pages, newest last. The engine stays the edit/delete
   *  + pending-marker surface for the newest window's rows. */
  messages: ChatSnapshot['list'];
  /** #225 — older pages load on demand (hidden offline, like the
   *  drawer's ChatPanel). */
  loadingEarlier: boolean;
  noMoreEarlier: boolean;
  loadEarlier: () => Promise<void>;
  /** The scroll container's element — the panel owns the auto-follow
   *  and deep-link anchor effects (chat/scroll). */
  scrollerRef: (el: HTMLDivElement) => void;
  myId: string | null;
  members: Member[];
  teams: TeamView[];
  cards: CardView[];
  crossCards: CrossCard[];
  workspaceBoards?: { id: string; name: string }[];
  workspaceTags: { id: string; name: string }[];
  /** The board's workspace — the edit composer's # menu reads the tag
   *  vocabulary from the entity store when it's present (#136). */
  workspaceId: string;
  boardId: string;
  boardName: string;
  canEditMsg: (message: ChatSnapshot['list'][number]) => boolean;
  canDeleteMsg: (message: ChatSnapshot['list'][number]) => boolean;
  editingKey: string | null;
  editDraft: string;
  setEditDraft: (draft: string) => void;
  setEditingId: (id: string | null) => void;
  setEditingKey: (key: string | null) => void;
  saveEdit: () => void;
  confirmId: string | null;
  startEdit: (message: ChatSnapshot['list'][number]) => void;
  askDelete: (message: ChatSnapshot['list'][number]) => void;
  markdownContext: () => MarkdownContext;
  onBodyClick: (event: MouseEvent) => void;
  onChipHover: (event: MouseEvent) => void;
}) {
  // #260 — the offline honesty gate, same as the drawer's ChatPanel: an
  // empty list is only "no messages yet" when the engine ever saw an
  // answer (live or saved); offline with nothing saved it says the
  // honest thing instead, and the rows' edit/delete (which never queue)
  // wait for a connection.
  const offline = useOffline();

  // Windowed rendering (card #139, perf rule 10): a long chat (older
  // pages loaded) paints a window around the scroll position, not the
  // world. Render-only, like the columns' window: the panel keeps every
  // signal; the list just paints fewer <li>s. Rows vary in height
  // (markdown bubbles), so the estimate refines from the rendered rows
  // after each window move — the shared math's drift is bounded by the
  // overscan.
  let scrollerEl: HTMLDivElement | null = null;
  let listEl: HTMLUListElement | null = null;
  const windowed = createWindowList({
    rows: () => props.messages,
    viewport: () => scrollerEl,
    list: () => listEl,
    estimate: 64,
    gap: 12, // gap-3
    rowSelector: '[data-msg-id]',
  });
  return (
    <div
      ref={(el) => {
        scrollerEl = el;
        props.scrollerRef(el);
      }}
      onScroll={windowed.onScroll}
      class="min-h-0 flex-1 overflow-y-auto px-4 py-3"
    >
      <Show
        when={props.messages.length > 0}
        fallback={
          <Show
            when={offline() && !props.engine.resolved()}
            fallback={
              <p class="py-8 text-center text-xs text-neutral-400">
                No messages yet — say hi, @mention people or teams.
              </p>
            }
          >
            {/* #260: never loaded on this device + offline ≠ "no
                messages yet" — the chat may have history; the device
                just can't reach it. The composer below still queues. */}
            <p class="py-8 text-center text-xs text-neutral-400">
              Messages need a connection — this chat isn't saved on this device yet.
            </p>
          </Show>
        }
      >
        {/* #225 — the trail reads oldest→newest, so the load-earlier
            affordance sits above the list; it hides once the history
            ran out (and offline, with the shared reason below). */}
        <div class="flex justify-center pb-2">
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
        <ul
          ref={(el) => {
            listEl = el;
          }}
          class="flex flex-col gap-3"
        >
          {/* Windowed rendering (card #139): long chats render a window
              around the scroll position; the spacers stand in for the
              off-window rows so the scroll geometry stays honest. */}
          <Show when={windowed.rendered().start > 0}>
            <li
              aria-hidden="true"
              class="shrink-0"
              style={{ height: `${windowed.rendered().start * 64}px` }}
            />
          </Show>
          <For each={windowed.rendered().slice}>
            {(message) => {
              const mine = () => message.author_id !== null && message.author_id === props.myId;
              return (
                <li
                  data-msg-id={message.id}
                  class={`group flex items-start gap-2 ${mine() ? 'flex-row-reverse' : ''}`}
                >
                  <Avatar src={message.avatar_url} name={message.author} size="sm" />
                  <div
                    class={`flex min-w-0 max-w-[85%] flex-col ${mine() ? 'items-end text-right' : ''}`}
                  >
                    <p
                      class={`flex items-center gap-2 text-[11px] text-neutral-400 ${mine() ? 'flex-row-reverse' : ''}`}
                    >
                      <span class="font-semibold text-neutral-500 dark:text-neutral-300">
                        {mine() ? 'You' : message.author}
                      </span>
                      <Show when={message.agent}>
                        {
                          <span
                            class="rounded bg-indigo-100 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300"
                            title="Sent through an MCP connection"
                          >
                            Agent
                          </span>
                        }
                      </Show>
                      <time>
                        {new Date(message.created_at).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </time>
                      <Show when={message.edited_at && !message.deleted_at}>
                        <span
                          class="italic"
                          title={`Edited ${new Date(message.edited_at!).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}`}
                        >
                          (edited)
                        </span>
                      </Show>
                      {/* The pending marker (#146): this row's op (the
                          send, an edit, a delete) is still in flight —
                          the engine already knows, the badge just shows
                          it. */}
                      <PendingBadge when={props.engine.isSaving(message.id)} />
                      {/* Offline (#260) the row's edit/delete can never
                          land (they don't queue like the composer), so
                          the affordances wait for a connection. */}
                      <Show
                        when={
                          !offline() && (props.canEditMsg(message) || props.canDeleteMsg(message))
                        }
                      >
                        <span
                          class={[
                            'flex items-center gap-1 transition-opacity',
                            props.confirmId === chatRowKey(message)
                              ? 'opacity-100'
                              : 'opacity-0 group-hover:opacity-100',
                          ]}
                        >
                          <Show when={props.canEditMsg(message)}>
                            <button
                              type="button"
                              title="Edit message"
                              class="rounded px-1 hover:bg-neutral-200 dark:hover:bg-neutral-700"
                              onClick={() => props.startEdit(message)}
                            >
                              ✏️
                            </button>
                          </Show>
                          <Show when={props.canDeleteMsg(message)}>
                            <button
                              type="button"
                              title={
                                props.confirmId === chatRowKey(message)
                                  ? 'Click again to delete'
                                  : 'Delete message'
                              }
                              class={[
                                'rounded px-1 text-[10px] font-semibold hover:bg-neutral-200 dark:hover:bg-neutral-700',
                                { 'text-red-500': props.confirmId === chatRowKey(message) },
                              ]}
                              onClick={() => props.askDelete(message)}
                            >
                              {props.confirmId === chatRowKey(message) ? 'Delete?' : '🗑'}
                            </button>
                          </Show>
                        </span>
                      </Show>
                    </p>
                    <Show
                      when={!message.deleted_at}
                      fallback={
                        // The deletion trail: real mention chips (avatars,
                        // hovers, rename-proof) + the role the deleter held.
                        <p
                          class="prose-card mt-0.5 text-xs italic text-neutral-400"
                          // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
                          innerHTML={renderMarkdown(
                            tombstoneLine(
                              message,
                              props.myId,
                              props.members,
                              props.teams,
                              'message',
                            ),
                            props.markdownContext(),
                          )}
                          onClick={props.onBodyClick}
                          onMouseOver={props.onChipHover}
                        />
                      }
                    >
                      <Show
                        // Keyed by chatRowKey, not the id (#230 reopened):
                        // the id swaps mid-edit, the key doesn't — an
                        // editor opened on a provisional row stays open
                        // across the swap, draft and focus intact.
                        when={props.editingKey !== chatRowKey(message)}
                        fallback={
                          <form
                            class={['mt-0.5 flex w-full flex-col gap-1.5', { 'text-left': mine() }]}
                            onSubmit={(event) => {
                              event.preventDefault();
                              props.saveEdit();
                            }}
                          >
                            <SmartTextarea
                              value={props.editDraft}
                              onInput={props.setEditDraft}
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
                              onSend={() => props.saveEdit()}
                              placeholder="Edit message…"
                            />
                            <div class="flex items-center justify-end gap-2 text-xs">
                              <button
                                type="button"
                                class="rounded-md px-2 py-0.5 font-medium text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                onClick={() => {
                                  props.setEditingId(null);
                                  props.setEditingKey(null);
                                }}
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={!props.editDraft.trim()}
                                class="rounded-md bg-indigo-600 px-2.5 py-0.5 font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
                              >
                                Save
                              </button>
                            </div>
                          </form>
                        }
                      >
                        <div
                          class={`prose-card mt-0.5 rounded-xl px-3 py-2 text-left text-sm leading-relaxed ${
                            mine()
                              ? 'bg-indigo-600 text-white! dark:bg-indigo-500'
                              : 'bg-neutral-100 dark:bg-neutral-800/60'
                          }`}
                          // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
                          innerHTML={renderMarkdown(message.body, props.markdownContext())}
                          onClick={props.onBodyClick}
                          onMouseOver={props.onChipHover}
                        />
                      </Show>
                    </Show>
                  </div>
                </li>
              );
            }}
          </For>
          <Show when={windowed.rendered().end < props.messages.length}>
            <li
              aria-hidden="true"
              class="shrink-0"
              style={{ height: `${(props.messages.length - windowed.rendered().end) * 64}px` }}
            />
          </Show>
        </ul>
        {/* #260 — with rows saved on the device, their edit/delete (and
            any older page) wait for a connection: the shared note
            under the list is why, where the affordances went. The
            empty case needs no second note — its honest face says it. */}
        <Show when={props.messages.length > 0}>
          <OfflineNote />
        </Show>
      </Show>
    </div>
  );
}
