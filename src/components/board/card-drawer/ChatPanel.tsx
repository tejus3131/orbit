// Extracted from CardDrawer (card #137): the chat tab — the comments
// list and the composer. Render-only: every signal/engine stays with
// the drawer (props in, events out) so a tab switch never resets a
// draft, an open editor, or an armed delete.
import { OfflineComposer, OfflineNote } from '../../OfflineNote';
import { For, Show } from 'solid-js';

import { useOffline } from '../../../lib/use-offline';
import { Avatar } from '../../Avatar';
import { PendingBadge } from '../../PendingBadge';
import { SmartTextarea } from '../SmartTextarea';
import { AccessPanel } from '../chat/AccessPanel';
import { whoDid } from '../../../lib/notification-text';
import { AgentBadge, bubbleClass, messageColumnClass, showWhole } from '../message-parts';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { tombstoneLine } from '../lines';
import { chatRowKey } from '../../../lib/chat-rows';
import { renderMarkdown, type MarkdownContext } from '../../../lib/markdown';
import type { CardView, CommentRow, CrossCard } from '../../../lib/boards';
import type { Member, TeamView } from '../../../lib/workspaces';
import type { BlockedMention, BlockedTeam } from '../../../lib/access';
import type { CommentsSnapshot } from './comments';
import type { Engine } from '../../../lib/sync';

export function ChatPanel(props: {
  card: CardView | undefined;
  canEdit: boolean;
  members: Member[];
  teams: TeamView[];
  cards: CardView[];
  crossCards: CrossCard[];
  workspaceBoards?: { id: string; name: string }[];
  boardName: string;
  workspaceTags: { id: string; name: string }[];
  /** The board's workspace — the composer's # menu reads the tag
   *  vocabulary from the entity store when it's present (#136). */
  workspaceId: string;
  myId: string | null;
  comments: CommentRow[];
  loadingEarlier: boolean;
  noMoreEarlier: boolean;
  loadEarlier: () => Promise<void>;
  /** The drawer owns the auto-follow scroller effect; the panel hands it
   *  the scroll container's element when it mounts. */
  scrollerRef: (el: HTMLDivElement) => void;
  commentsEngine: Engine<CommentsSnapshot>;
  commentDraft: string;
  setCommentDraft: (draft: string) => void;
  post: () => void;
  canEditComment: (comment: CommentRow) => boolean;
  canDeleteComment: (comment: CommentRow) => boolean;
  startCommentEdit: (comment: CommentRow) => void;
  saveCommentEdit: () => void;
  askDeleteComment: (comment: CommentRow) => void;
  confirmCommentId: string | null;
  commentEditKey: string | null;
  setEditingCommentId: (id: string | null) => void;
  setCommentEditKey: (key: string | null) => void;
  commentEditDraft: string;
  setCommentEditDraft: (draft: string) => void;
  blocked: BlockedMention[];
  blockedTeams: BlockedTeam[];
  accessNote: string | null;
  setAccessNote: (note: string | null) => void;
  accessBusy: boolean;
  askAdmins: () => Promise<void>;
  grantAccess: () => Promise<void>;
  setBlocked: (blocked: BlockedMention[]) => void;
  setBlockedTeams: (teams: BlockedTeam[]) => void;
  accessDelegation: boolean;
  isWsAdmin: boolean;
  markdownContext: () => MarkdownContext;
  onBodyClick: (event: MouseEvent) => void;
  onBodyHover: (event: MouseEvent) => void;
}) {
  // #260 — the offline honesty gate: an empty list is only "no comments
  // yet" when the engine ever saw an answer (live or saved). Offline
  // with nothing saved the fetch never lands, so the empty state says
  // the honest thing instead. Also hides the server-bound controls
  // (older pages, edit/delete of rows this device can only read).
  const offline = useOffline();
  return (
    <>
      {/* ── comments label ──────────────────────────────────────────── */}
      <div class="flex shrink-0 items-center justify-between border-t border-orb-line px-5 pb-1 pt-2">
        <span class="text-xs font-semibold uppercase tracking-wider text-orb-text-3">
          Comments · {props.comments.length}
        </span>
        {/* "Load earlier" pages the server — hidden offline, with the
            shared reason where the button was (#260: nothing that
            can't be done stays silent). OfflineNote self-hides
            online, so the row needs no extra gate. */}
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
        <OfflineNote />
      </div>

      {/* ── comments: the ONLY scrollable region, latest at the bottom ── */}
      <div ref={(el) => props.scrollerRef(el)} class="min-h-0 flex-1 overflow-y-auto px-5 py-1">
        <Show
          when={props.comments.length > 0}
          fallback={
            <Show
              when={offline() && !props.commentsEngine.resolved()}
              fallback={
                <p class="py-6 text-center text-xs text-orb-text-3">
                  No comments yet — mention cards as #12, people as @name, use markdown.
                </p>
              }
            >
              {/* #260: never loaded on this device + offline ≠ "no
                  comments yet" — the history may exist; the device
                  just can't reach it. The composer below still queues. */}
              <p class="py-6 text-center text-xs text-orb-text-3">
                Comments need a connection — they aren’t saved on this device yet.
              </p>
            </Show>
          }
        >
          <ul class="flex flex-col gap-3 py-1">
            <For each={props.comments}>
              {(comment) => {
                const fromMe = () => comment.author_id !== null && comment.author_id === props.myId;
                // Your side is what you typed: your agent speaks from the other one.
                const mine = () => fromMe() && !comment.agent;
                const editing = () => props.commentEditKey === chatRowKey(comment);
                return (
                  <li
                    data-comment-id={comment.id}
                    class={`group flex items-start gap-2 ${mine() ? 'flex-row-reverse' : ''}`}
                  >
                    <Avatar src={comment.avatar_url} name={comment.author} size="sm" />
                    <div class={messageColumnClass(mine(), editing())}>
                      <p
                        class={`flex items-center gap-2 text-orb-xs text-orb-text-3 ${mine() ? 'flex-row-reverse' : ''}`}
                      >
                        <span class="font-semibold text-orb-text-2">
                          {whoDid(comment.author, fromMe(), comment.agent, comment.connection_name)}
                        </span>
                        <Show when={comment.agent}>
                          <AgentBadge connection={comment.connection_name} />
                        </Show>
                        <time>
                          {new Date(comment.created_at).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </time>
                        <Show when={comment.edited_at && !comment.deleted_at}>
                          <span
                            class="italic"
                            title={`Edited ${new Date(comment.edited_at!).toLocaleString(
                              undefined,
                              {
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                              },
                            )}`}
                          >
                            (edited)
                          </span>
                        </Show>
                        {/* The pending marker (#146): this comment's
                            op is still in flight — the engine's guard
                            already knows, the badge just shows it. */}
                        <PendingBadge when={props.commentsEngine.isSaving(comment.id)} />
                        {/* Offline (#260) the row's edit/delete can never
                            land (they don't queue like the composer), so
                            the affordances wait for a connection — the
                            OfflineNote in the header row carries why. */}
                        <Show
                          when={
                            !editing() &&
                            !offline() &&
                            (props.canEditComment(comment) || props.canDeleteComment(comment))
                          }
                        >
                          <span
                            class={[
                              'flex items-center gap-1 transition-opacity',
                              props.confirmCommentId === chatRowKey(comment)
                                ? 'opacity-100'
                                : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
                            ]}
                          >
                            <Show when={props.canEditComment(comment)}>
                              <button
                                type="button"
                                title="Edit comment"
                                class="rounded-orb-xs p-0.5 hover:bg-orb-bg-2 hover:text-orb-text"
                                onClick={() => props.startCommentEdit(comment)}
                              >
                                <Icon name="pencil-simple" />
                              </button>
                            </Show>
                            <Show when={props.canDeleteComment(comment)}>
                              <button
                                type="button"
                                title={
                                  props.confirmCommentId === chatRowKey(comment)
                                    ? 'Click again to delete'
                                    : 'Delete comment'
                                }
                                class={[
                                  'rounded-orb-xs p-0.5 text-orb-xs font-medium hover:bg-orb-bg-2 hover:text-orb-text',
                                  {
                                    'text-orb-danger':
                                      props.confirmCommentId === chatRowKey(comment),
                                  },
                                ]}
                                onClick={() => props.askDeleteComment(comment)}
                              >
                                {props.confirmCommentId === chatRowKey(comment) ? (
                                  'Delete?'
                                ) : (
                                  <Icon name="trash" />
                                )}
                              </button>
                            </Show>
                          </span>
                        </Show>
                      </p>
                      <Show
                        when={!comment.deleted_at}
                        fallback={
                          // The deletion trail: real mention chips (avatars,
                          // hovers, rename-proof) + the role the deleter held.
                          <p
                            class="prose-card mt-0.5 text-xs italic text-orb-text-3"
                            // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
                            innerHTML={renderMarkdown(
                              tombstoneLine(
                                comment,
                                props.myId,
                                props.members,
                                props.teams,
                                'comment',
                              ),
                              props.markdownContext(),
                            )}
                            onClick={props.onBodyClick}
                            onMouseOver={props.onBodyHover}
                          />
                        }
                      >
                        <Show
                          // Keyed by chatRowKey, not the id (#230
                          // reopened): the id swaps mid-edit, the key
                          // doesn't — an editor opened on a provisional
                          // row stays open across the swap, draft and
                          // focus intact.
                          when={!editing()}
                          fallback={
                            <form
                              ref={showWhole}
                              class={[
                                'mt-0.5 flex w-full flex-col gap-1.5',
                                { 'text-left': mine() },
                              ]}
                              onSubmit={(event) => {
                                event.preventDefault();
                                props.saveCommentEdit();
                              }}
                            >
                              <SmartTextarea
                                value={props.commentEditDraft}
                                onInput={props.setCommentEditDraft}
                                members={props.members}
                                teams={props.teams}
                                cards={props.cards}
                                workspaceTags={props.workspaceTags}
                                workspaceId={props.workspaceId}
                                crossCards={props.crossCards}
                                workspaceBoards={props.workspaceBoards}
                                boardName={props.boardName}
                                board={{ id: props.card?.board_id ?? '', name: props.boardName }}
                                rows={2}
                                sendOnEnter
                                onSend={() => props.saveCommentEdit()}
                                placeholder="Edit comment…"
                              />
                              <div class="flex items-center justify-end gap-2 text-xs">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    props.setEditingCommentId(null);
                                    props.setCommentEditKey(null);
                                  }}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  type="submit"
                                  size="sm"
                                  disabled={!props.commentEditDraft.trim()}
                                >
                                  Save
                                </Button>
                              </div>
                            </form>
                          }
                        >
                          <div
                            class={bubbleClass(mine())}
                            onClick={props.onBodyClick}
                            onMouseOver={props.onBodyHover}
                            // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify) and re-whitelists iframe hosts
                            innerHTML={renderMarkdown(comment.body, props.markdownContext())}
                          />
                        </Show>
                      </Show>
                    </div>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </div>

      {/* ── composer (fixed at the bottom) ───────────────────────────── */}
      <div class="shrink-0 border-t border-orb-line px-5 py-3">
        {/* Blocked mentions: the send-time indication. The server never
          notified these people or teams — the author decides. */}
        <AccessPanel
          blocked={props.blocked}
          blockedTeams={props.blockedTeams}
          accessNote={props.accessNote}
          setAccessNote={props.setAccessNote}
          accessBusy={props.accessBusy}
          accessDelegation={props.accessDelegation}
          isWsAdmin={props.isWsAdmin}
          grantAccess={props.grantAccess}
          askAdmins={props.askAdmins}
          setBlocked={props.setBlocked}
          setBlockedTeams={props.setBlockedTeams}
        />
        <Show when={props.commentsEngine.failed().length > 0}>
          <p class="mb-2 flex items-center gap-2 rounded-orb-sm bg-orb-danger-tint px-3 py-2 text-xs text-orb-danger">
            Couldn't post that comment — {props.commentsEngine.failed()[0]?.error}
            <button
              type="button"
              class="font-semibold underline"
              onClick={() => props.commentsEngine.retry(props.commentsEngine.failed()[0]!.id)}
            >
              Retry
            </button>
            <button
              type="button"
              class="font-semibold underline"
              onClick={() => props.commentsEngine.dismiss(props.commentsEngine.failed()[0]!.id)}
            >
              Dismiss
            </button>
          </p>
        </Show>
        <Show
          when={props.canEdit}
          fallback={
            <Show
              when={offline()}
              fallback={
                <p class="text-center text-xs text-orb-text-3">
                  View only — ask an admin for write access to comment.
                </p>
              }
            >
              <OfflineComposer what="commenting" />
            </Show>
          }
        >
          <form
            class="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              props.post();
            }}
          >
            <SmartTextarea
              value={props.commentDraft}
              onInput={props.setCommentDraft}
              members={props.members}
              teams={props.teams}
              cards={props.cards}
              workspaceTags={props.workspaceTags}
              workspaceId={props.workspaceId}
              crossCards={props.crossCards}
              workspaceBoards={props.workspaceBoards}
              boardName={props.boardName}
              board={{ id: props.card?.board_id ?? '', name: props.boardName }}
              rows={2}
              sendOnEnter
              onSend={() => props.post()}
              placeholder="Write a comment… markdown, @ to mention, # to cite a card"
            />
            <div class="flex items-center justify-between">
              <span class="text-orb-xs text-orb-text-3">
                <kbd class="rounded border border-orb-line-2 px-1">Enter</kbd> to send ·
                <kbd class="rounded border border-orb-line-2 px-1">Shift+Enter</kbd> new line ·
                <span class="font-semibold">@</span> mention ·<span class="font-semibold">#</span>{' '}
                cite
              </span>
              <Button type="submit" size="sm" disabled={!props.commentDraft.trim()}>
                Send
              </Button>
            </div>
          </form>
        </Show>
      </div>
    </>
  );
}
