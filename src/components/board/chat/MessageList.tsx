// Extracted from BoardChat (card #137): the message list — bubbles,
// tombstones, the inline editor, and the pending/affordance markers.
// Render-only: every signal/engine stays with the panel (props in,
// events out) so the list never owns state a re-render would reset.
import { OfflineNote } from '../../OfflineNote';
import { For, Show } from 'solid-js';

import { useOffline } from '../../../lib/use-offline';
import { Avatar } from '../../Avatar';
import { PendingBadge } from '../../PendingBadge';
import { SendButton } from '../../editor/SendButton';
import { SmartTextarea } from '../SmartTextarea';
import { whoDid } from '../../../lib/notification-text';
import { AgentBadge, bubbleClass, messageColumnClass, showWhole } from '../message-parts';
import { Button } from '../../ui/Button';
import { splitFiles } from '../../../lib/file-refs';
import { MessageFiles } from '../../files/FileView';
import { LinkPreviews } from '../LinkPreviews';
import { MessageActions, MessageQuote } from '../message-reply';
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
  /** Draws the message at an index, so the panel can scroll to it. */
  revealRef: (reveal: (index: number) => void) => void;
  canEdit: boolean;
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
  board?: { id: string; name: string };
  /** For a wide page: its own room at the sides. */
  class?: string;
  /** Said while there are no messages. */
  empty?: string;
  canEditMsg: (message: ChatSnapshot['list'][number]) => boolean;
  canDeleteMsg: (message: ChatSnapshot['list'][number]) => boolean;
  editingKey: string | null;
  editDraft: string;
  setEditDraft: (draft: string) => void;
  setEditingId: (id: string | null) => void;
  setEditingKey: (key: string | null) => void;
  saveEdit: () => void;
  startEdit: (message: ChatSnapshot['list'][number]) => void;
  /** Answer this message in the text box. */
  startReply: (message: ChatSnapshot['list'][number]) => void;
  copyLink: (id: string) => void;
  /** A quote leads to the message it quotes. */
  onOpenQuote: (id: string) => void;
  askDelete: (message: ChatSnapshot['list'][number]) => void;
  markdownContext: () => MarkdownContext;
  onBodyClick: (event: MouseEvent) => void;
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
  props.revealRef(windowed.reveal);
  return (
    <div
      ref={(el) => {
        scrollerEl = el;
        props.scrollerRef(el);
      }}
      onScroll={windowed.onScroll}
      class={['min-h-0 flex-1 overflow-y-auto px-4 py-3', props.class]}
    >
      <Show
        when={props.messages.length > 0}
        fallback={
          <Show
            when={offline() && !props.engine.resolved()}
            fallback={
              <p class="py-8 text-center text-xs text-orb-text-3">
                {props.empty ?? 'No messages yet — say hi, @mention people or teams.'}
              </p>
            }
          >
            {/* #260: never loaded on this device + offline ≠ "no
                messages yet" — the chat may have history; the device
                just can't reach it. The composer below still queues. */}
            <p class="py-8 text-center text-xs text-orb-text-3">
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
              class="text-orb-xs font-medium text-orb-accent-text hover:underline"
              onClick={() => void props.loadEarlier()}
            >
              ↑ Load earlier
            </button>
          </Show>
          <Show when={props.loadingEarlier}>
            <span class="orb-wait text-orb-xs text-orb-text-3">Loading…</span>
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
              const fromMe = () => message.author_id !== null && message.author_id === props.myId;
              // Your side is what you typed: your agent speaks from the other one.
              const mine = () => fromMe() && !message.agent;
              const editing = () => props.editingKey === chatRowKey(message);
              return (
                <li
                  data-msg-id={message.id}
                  class={`group relative flex items-start gap-2 ${mine() ? 'flex-row-reverse' : ''}`}
                >
                  <Avatar
                    src={message.avatar_url}
                    name={message.author}
                    size="sm"
                    userId={message.author_id}
                  />
                  <div class={messageColumnClass(mine(), editing())}>
                    <p
                      class={`flex items-center gap-2 text-orb-xs text-orb-text-3 ${mine() ? 'flex-row-reverse' : ''}`}
                    >
                      <span
                        class="font-semibold text-orb-text-2"
                        data-user-id={message.author_id ?? undefined}
                      >
                        {whoDid(message.author, fromMe(), message.agent, message.connection_name)}
                      </span>
                      <Show when={message.agent}>
                        <AgentBadge connection={message.connection_name} />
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
                    </p>
                    <Show when={!message.deleted_at && message.quote}>
                      {(quote) => (
                        <MessageQuote
                          quote={quote()}
                          what="message"
                          rows={props.messages}
                          myId={props.myId}
                          members={props.members}
                          teams={props.teams}
                          onOpen={props.onOpenQuote}
                        />
                      )}
                    </Show>
                    <Show
                      when={!message.deleted_at}
                      fallback={
                        // The deletion trail: real mention chips (avatars,
                        // hovers, rename-proof) + the role the deleter held.
                        <p
                          class="prose-card mt-0.5 text-xs italic text-orb-text-3"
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
                        />
                      }
                    >
                      <Show
                        // Keyed by chatRowKey, not the id (#230 reopened):
                        // the id swaps mid-edit, the key doesn't — an
                        // editor opened on a provisional row stays open
                        // across the swap, draft and focus intact.
                        when={!editing()}
                        fallback={
                          <form
                            ref={showWhole}
                            class={['mt-0.5 w-full', { 'text-left': mine() }]}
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
                              boardName={props.board?.name}
                              board={props.board}
                              rows={1}
                              sendOnEnter
                              autofocus
                              onSend={() => props.saveEdit()}
                              placeholder="Edit message"
                              actions={
                                <>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                      props.setEditingId(null);
                                      props.setEditingKey(null);
                                    }}
                                  >
                                    Cancel
                                  </Button>
                                  <SendButton label="Save" disabled={!props.editDraft.trim()} />
                                </>
                              }
                            />
                          </form>
                        }
                      >
                        <Show when={splitFiles(message.body).text}>
                          {(text) => (
                            <div
                              class={bubbleClass(mine())}
                              // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
                              innerHTML={renderMarkdown(text(), props.markdownContext())}
                              onClick={props.onBodyClick}
                            />
                          )}
                        </Show>
                        <MessageFiles
                          files={splitFiles(message.body).files}
                          row={message.id}
                          mine={mine()}
                        />
                        <LinkPreviews body={splitFiles(message.body).text} mine={mine()} />
                      </Show>
                    </Show>
                  </div>
                  {/* A message still on its way cannot be answered or linked, and offline
                      (#260) nothing but its link would work. */}
                  <Show when={!editing() && !message.deleted_at}>
                    <MessageActions
                      what="message"
                      onReply={
                        props.canEdit && !offline() && message.seq != null
                          ? () => props.startReply(message)
                          : undefined
                      }
                      onCopyLink={
                        message.seq != null ? () => props.copyLink(message.id) : undefined
                      }
                      onEdit={
                        !offline() && props.canEditMsg(message)
                          ? () => props.startEdit(message)
                          : undefined
                      }
                      onDelete={
                        !offline() && props.canDeleteMsg(message)
                          ? () => props.askDelete(message)
                          : undefined
                      }
                    />
                  </Show>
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
