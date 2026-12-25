// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6). The drawer's panels and
// slices live in ./card-drawer/ (card #137); this entry keeps every
// signal/effect/engine so ownership, creation order, and reactivity
// stay exactly what they were when it was one file.
import { useNavigate, useSearchParams } from '@solidjs/router';
import { Show, createEffect, createMemo, createSignal, onCleanup, onSettled } from 'solid-js';

import { ChatPrefMenu } from './ChatPrefMenu';
import { markSeen, unseenCount } from '../../lib/seen';
import { openCardScope } from '../../lib/open-scopes';
import { useEntities } from '../../lib/entity-store';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Tabs } from '../ui/Tabs';
import { createEditDrafts } from './card-drawer/edit-drafts';
import { markCardNotificationsSeen } from '../../lib/notifications';
import { CARD_TABS, type CardDrawerProps, type CardTab } from './card-drawer/types';
import { createCardTimeline } from './card-drawer/timeline';
import { createCardComments } from './card-drawer/comments';
import { createMentionAccess } from './card-drawer/mention-access';
import { applyBacklinkAnchors } from './card-drawer/backlink-anchors';
import { ActivityPanel } from './card-drawer/ActivityPanel';
import { CardHeader } from './card-drawer/CardHeader';
import { CardQuestions } from './card-drawer/CardQuestions';
import { CardStatus } from './card-drawer/CardStatus';
import { DetailsPanel } from './card-drawer/DetailsPanel';
import { ChatPanel } from './card-drawer/ChatPanel';

export function CardDrawer(props: CardDrawerProps) {
  // Swap-safe resolution: a card clicked mid-provisional carries a temp id;
  // the durable echo swaps it (same client_op, new id). Resolve by id first,
  // then by client_op — every server call and stream key uses the result.
  //
  // Store first (#134 phase 2, the CardFace pattern, ui-data rule 1): the
  // durable row is the ONE reference — a title, description, resolve or
  // count change repaints the drawer in the frame the op (this device's
  // or a peer's relay) writes it, with zero refetches. The threaded slice
  // answers only for the two moments the store cannot have the row: a
  // cold paint before any snapshot carrying the card merged, and a
  // provisional (temp-id) row the echo has not ingested yet — the swap
  // case keeps answering from the slice until its durable row's snapshot
  // lands and a reopen resolves by id. Store first, snapshot fallback —
  // never the reverse. The chips derive from the links (L2 rule 4) when
  // the store row exists; a slice row still carries its embedded copies.
  const entities = useEntities();
  const card = createMemo(() => {
    const durable = entities.cardById(props.cardId);
    if (durable) {
      // The comment stats come from the counter row (#134 closeout) —
      // the card row carries no copy (one reference, L2 rule 1); the
      // drawer's downstream readers (the seen stamp, the comment
      // guard's countBefore) re-join them here.
      const counter = entities.counterByCard(durable.id);
      return {
        ...durable,
        tags: entities.tagsOfCard(durable.id),
        comment_count: counter?.comment_count ?? 0,
        last_comment_at: counter?.last_comment_at ?? null,
      };
    }
    return (
      props.cards.find((c) => c.id === props.cardId) ??
      (props.clientOp ? props.cards.find((c) => c.client_op === props.clientOp) : undefined)
    );
  });
  // The RESOLVED id, as a memo (#244): the card object's identity churns
  // on every cards-store write (the fold lands fresh identities for the
  // same row), but the drawer's re-arm points — the two slices' engine
  // keys (whose stream memo re-runs on any tracked read) and the
  // mark-seen POST (Solid 2's split effects never compare values) — must
  // react only to a REAL id change: a card switch or the provisional→
  // durable swap. The memo's === holds the id stable through that churn.
  const cardIdNow = createMemo(() => card()?.id ?? props.cardId);

  /** What counts as REAL in this card's markdown: board members (mentions)
   *  and the card numbers that exist (#citations).
   *  The name-bearing vocabularies — members, teams, tags — resolve from
   *  the entity store by id at render time (#136, ui-data rules 1–2):
   *  reading the name inside the context is what tracks the store write,
   *  so a rename re-renders every rendered body with zero refetches. The
   *  id lists (cards, crossCards) still ride the props — they are board
   *  slices, not name copies. (One `entities` binding serves the whole
   *  component — the drawer's card read above shares it.) */
  const markdownContext = () => ({
    members: entities.membersOfWorkspace(props.workspaceId),
    // Boards the viewer can reach — board chips resolve current names and
    // render locked for the rest (same privacy the card gate has).
    boards: props.workspaceBoards ?? [],
    // Org-wide numbers (#N is unique across the workspace now): the union
    // of this board's cards and every card reachable cross-board.
    cardNumbers: [
      ...props.cards.map((c) => c.number).filter((number): number is number => number !== null),
      ...props.crossCards
        .map((c) => c.number)
        .filter((number): number is number => number !== null),
    ],
    // Citations always name the board ("Board #12") so they can't be
    // confused with #tags of the same name.
    cardRefs: new Map<number, { title: string | null; board: string }>(
      [
        ...props.cards.map((c) => [c.number, { title: c.title, board: props.boardName }]),
        ...props.crossCards.map((c) => [c.number, { title: c.title, board: c.board_name }]),
      ].filter(([num]) => num !== null) as [number, { title: string | null; board: string }][],
    ),
    // Everything this viewer can reach: this board's cards + cross-board
    // cards. References beyond the set render as private.
    accessibleCardIds: new Set<string>([
      ...props.cards.map((c) => c.id),
      ...props.crossCards.map((c) => c.id),
    ]),
    // Cross-board chips read "Board › Card title".
    crossCards: new Map(
      props.crossCards.map((c) => [c.id, { title: c.title, board: c.board_name }]),
    ),
    // Team chips resolve to the team's current name.
    teams: entities.teamsOfWorkspace(props.workspaceId),
    // Tag chips too — renames update every rendered body live.
    tags: entities.tagsOfWorkspace(props.workspaceId),
  });

  // Escape leaves a field first (which saves it), then closes the panel.
  const onDrawerKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (target?.matches?.('input, textarea, select, [contenteditable="true"]')) target.blur();
    else props.onClose();
  };
  document.addEventListener('keydown', onDrawerKey);
  onCleanup(() => document.removeEventListener('keydown', onDrawerKey));

  // The assignee picker closes on click-away (document-level listener;
  // the picker's own subtree stops propagation).
  const onPickerAway = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (pickerOpen() && !target?.closest?.('[data-assign-picker]')) setPickerOpen(false);
  };
  document.addEventListener('mousedown', onPickerAway);
  onCleanup(() => document.removeEventListener('mousedown', onPickerAway));

  // Description: rendered markdown by default, textarea when editing.
  const [editingBody, setEditingBody] = createSignal(false);
  const [pickerOpen, setPickerOpen] = createSignal(false);

  // The tab is in the address, so back, refresh and a link keep it; changing
  // it replaces the history step.
  const [params, setParams] = useSearchParams<{ tab?: string }>();
  const tab = (): CardTab => CARD_TABS.find((name) => name === params.tab) ?? 'details';
  const setTab = (next: CardTab) =>
    setParams({ tab: next === 'details' ? undefined : next }, { replace: true });
  // "Saved" shows briefly after a change is handed to the outbox.
  const [saved, setSaved] = createSignal(false);
  let savedTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(savedTimer));
  // An open drawer is an open scope (its fresh rows don't toast); it
  // re-keys when the provisional id swaps for the durable echo.
  let releaseScope: (() => void) | undefined;
  createEffect(
    () => cardIdNow(),
    (id) => {
      releaseScope?.();
      releaseScope = openCardScope(id);
    },
  );
  onCleanup(() => releaseScope?.());

  // ── blocked mentions: people who can't see this board ─────────────────
  const access = createMentionAccess(props, { card, cardIdNow });

  // ── the card's comments: engine, pagination, composer, edit/delete ───
  const chat = createCardComments(props, {
    card,
    cardIdNow,
    checkBlocked: access.checkBlocked,
    showAccessNote: access.showAccessNote,
  });

  // Title and description edits: what is typed, and how it gets saved.
  const drafts = createEditDrafts(props, {
    card,
    editingBody,
    setEditingBody,
    onSaved: () => {
      setSaved(true);
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => setSaved(false), 2000);
    },
    onDescription: (description) => access.checkBlocked(description),
  });

  // ── the activity timeline: every change to this card ────────────────
  const { events, timelineRows, timelineEngine, loadingEarlier, noMoreEarlier, loadEarlier } =
    createCardTimeline(props, { cardIdNow, tab });
  // #260 — offline, an empty timeline is only "everything lands here"
  // when this card's page was ever delivered (live or saved); otherwise
  // the placeholder says the honest thing (needs a connection).
  const offline = useOffline();
  const activityNeedsConnection = () => offline() && !timelineEngine.resolved();

  // ── backlink anchors ─────────────────────────────────────────────────
  applyBacklinkAnchors({ tab, setTab, comments: chat.comments, events, card });

  // The scroller: latest at the bottom; auto-follow new comments.
  let commentsScroll: HTMLDivElement | undefined;
  createEffect(
    () => [chat.comments().length, tab()] as const,
    () => {
      queueMicrotask(() => {
        if (commentsScroll) commentsScroll.scrollTop = commentsScroll.scrollHeight;
      });
    },
  );

  // Mark seen: on open, as new activity lands, AND when the resolved id
  // swaps (a card opened mid-provisional changes id when its durable echo
  // lands). The client_op is the card's STABLE identity — marking under it
  // means the badge clears no matter which row id the store held.
  onSettled(() => {
    markSeen(props.cardId, 0, props.clientOp);
  });
  // Seeing a card's mentions/comments/assignments marks its inbox rows read
  // (id-swap safe). With unread comments that is when Comments is showing,
  // not merely when the card opens on Details.
  const seenNow = createMemo(() => {
    const current = card();
    const unread = current ? unseenCount(current) : 0;
    return tab() === 'comments' || unread === 0 ? cardIdNow() : null;
  });
  createEffect(
    () => seenNow(),
    (id) => {
      if (id) void markCardNotificationsSeen(id).catch(() => {});
    },
  );
  // Seen = the card's comment count (the badge tracks the same number),
  // once the comments are actually on screen.
  createEffect(
    () => {
      const list = chat.comments();
      const count = Math.max(list.length, card()?.comment_count ?? 0);
      return { id: cardIdNow(), count, shown: tab() === 'comments' };
    },
    ({ id, count, shown }) => {
      if (!id || !shown) return;
      markSeen(id, count, props.clientOp);
    },
  );

  /** Citations ([data-card-ref="#12"]) open that card — this device knows
   *  how, the drawer only sees the number. */
  /** Team chips route to the team page — this drawer knows the workspace. */
  const navigate = useNavigate();

  /** Citations open cards, tag chips jump to search — and any click
   *  clears the hover card (it must never stick around after acting). */
  const onBodyClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const user = target?.closest?.('[data-user-id]');
    if (user) {
      event.preventDefault();
      props.onHover(null);
      navigate(`/u/${user.getAttribute('data-user-id') ?? ''}`);
      return;
    }
    const ref = target?.closest?.('[data-card-ref]');
    if (ref) {
      event.preventDefault();
      props.onHover(null);
      props.onOpenCardRef(Number(ref.getAttribute('data-card-ref')));
      return;
    }
    const cross = target?.closest?.('[data-card-id]');
    if (cross) {
      event.preventDefault();
      props.onHover(null);
      // Backlink anchors ride on the chip: open the citing comment /
      // description event, not just the card.
      props.onOpenCrossCard(cross.getAttribute('data-card-id') ?? '', {
        commentId: cross.getAttribute('data-comment-id') ?? undefined,
        event: cross.getAttribute('data-event') ?? undefined,
      });
      return;
    }
    const tag = target?.closest?.('[data-tag-id]');
    if (tag) {
      event.preventDefault();
      props.onHover(null);
      props.onOpenTag(tag.getAttribute('data-tag-id') ?? '');
      return;
    }
    const teamChip = target?.closest?.('[data-team-id]');
    if (teamChip) {
      event.preventDefault();
      props.onHover(null);
      if (props.workspaceId) {
        navigate(`/t/${teamChip.getAttribute('data-team-id') ?? ''}`);
      }
      return;
    }
    const boardChip = target?.closest?.('[data-board-id]');
    if (boardChip) {
      event.preventDefault();
      props.onHover(null);
      // A backlink chip carries the citing message: land ON it, not just
      // on the board.
      const anchor = boardChip.getAttribute('data-message-id');
      navigate(
        `/b/${boardChip.getAttribute('data-board-id') ?? ''}${anchor ? `?chat=${anchor}` : ''}`,
      );
      return;
    }
    const prio = target?.closest?.('[data-priority]');
    if (prio) {
      event.preventDefault();
      props.onHover(null);
      navigate(`/search?priority=${encodeURIComponent(prio.getAttribute('data-priority') ?? '')}`);
    }
  };

  /** Hovering a mention, citation, cross-board ref, tag, or TEAM chip
   *  raises a detail card; moving off any of them clears it. */
  const onBodyHover = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const around = target?.closest?.(
      '[data-user-id], [data-card-ref], [data-card-id], [data-tag-id], [data-team-id]',
    );
    if (!around) {
      props.onHover(null);
      return;
    }
    const rect = around.getBoundingClientRect();
    const userId = around.getAttribute('data-user-id');
    if (userId) {
      props.onHover({ kind: 'user', id: userId, rect });
      return;
    }
    const tagId = around.getAttribute('data-tag-id');
    if (tagId) {
      props.onHover({ kind: 'tag', id: tagId, rect });
      return;
    }
    const cardRef =
      around.getAttribute('data-card-ref') ?? around.getAttribute('data-card-id') ?? '';
    if (cardRef) props.onHover({ kind: 'card', id: cardRef, rect });
    const teamId = around.getAttribute('data-team-id');
    if (teamId) props.onHover({ kind: 'team', id: teamId, rect });
  };

  return (
    <>
      <CardHeader
        card={card()}
        canEdit={props.canEdit}
        saved={saved()}
        draft={drafts.titleDraft()}
        held={drafts.titleHeld()}
        onType={drafts.typeTitle}
        onSave={drafts.saveTitle}
        onDiscard={drafts.dropTitle}
        onResolve={(resolved) => props.onResolve(cardIdNow(), resolved)}
        onClose={props.onClose}
      />

      <CardStatus
        card={card()}
        canEdit={props.canEdit}
        onMark={(change) => props.onMark(cardIdNow(), change)}
      />

      <CardQuestions
        card={card()}
        canEdit={props.canEdit}
        onMark={(change) => props.onMark(cardIdNow(), change)}
      />

      <Tabs
        label="Card"
        fill
        tabs={[
          { id: 'details', label: 'Details' },
          {
            id: 'comments',
            label: 'Comments',
            count: card()?.comment_count ?? chat.comments().length,
          },
          { id: 'activity', label: 'Activity' },
        ]}
        value={tab()}
        onChange={(id) => setTab(id as CardTab)}
      >
        <Show when={tab() === 'details'}>
          <div class="flex shrink-0 justify-end px-5 pt-1 empty:hidden">
            <OfflineNote label="Offline · read only" />
          </div>
          <DetailsPanel
            card={card()}
            canEdit={props.canEdit}
            members={props.members}
            teams={props.teams}
            cards={props.cards}
            crossCards={props.crossCards}
            workspaceBoards={props.workspaceBoards}
            boardName={props.boardName}
            workspaceId={props.workspaceId}
            workspaceTags={props.workspaceTags}
            lists={props.lists}
            onMove={(listId) => props.onMove(cardIdNow(), listId)}
            pickerOpen={pickerOpen()}
            setPickerOpen={setPickerOpen}
            editingBody={editingBody()}
            startEditing={drafts.startEditing}
            saveBody={drafts.saveBody}
            cancelBody={drafts.cancelBody}
            bodyConflict={drafts.conflict()}
            bodyDraft={drafts.bodyDraft()}
            setBodyDraft={drafts.setBodyDraft}
            onUpdate={drafts.update}
            onMark={(change) => props.onMark(cardIdNow(), change)}
            markdownContext={markdownContext}
            onBodyClick={onBodyClick}
            onBodyHover={onBodyHover}
          />
        </Show>

        <Show when={tab() === 'activity'}>
          <ActivityPanel
            events={events()}
            timelineRows={timelineRows()}
            loadingEarlier={loadingEarlier()}
            noMoreEarlier={noMoreEarlier()}
            loadEarlier={loadEarlier}
            activityNeedsConnection={activityNeedsConnection()}
            meId={props.myId}
            onBodyClick={onBodyClick}
            onBodyHover={onBodyHover}
          />
        </Show>

        <Show when={tab() === 'comments'}>
          <div class="flex shrink-0 justify-end px-5 pt-1">
            <ChatPrefMenu scopeType="card" scopeId={cardIdNow()} />
          </div>
          <ChatPanel
            card={card()}
            canEdit={props.canEdit}
            members={props.members}
            teams={props.teams}
            cards={props.cards}
            crossCards={props.crossCards}
            workspaceBoards={props.workspaceBoards}
            boardName={props.boardName}
            workspaceTags={props.workspaceTags}
            workspaceId={props.workspaceId}
            myId={props.myId}
            comments={chat.comments()}
            loadingEarlier={chat.loadingEarlier()}
            noMoreEarlier={chat.noMoreEarlier()}
            loadEarlier={chat.loadEarlier}
            scrollerRef={(el) => {
              commentsScroll = el;
            }}
            commentsEngine={chat.commentsEngine}
            commentDraft={chat.commentDraft()}
            setCommentDraft={chat.setCommentDraft}
            post={chat.post}
            canEditComment={chat.canEditComment}
            canDeleteComment={chat.canDeleteComment}
            startCommentEdit={chat.startCommentEdit}
            saveCommentEdit={chat.saveCommentEdit}
            askDeleteComment={chat.askDeleteComment}
            confirmCommentId={chat.confirmCommentId()}
            commentEditKey={chat.commentEditKey()}
            setEditingCommentId={chat.setEditingCommentId}
            setCommentEditKey={chat.setCommentEditKey}
            commentEditDraft={chat.commentEditDraft()}
            setCommentEditDraft={chat.setCommentEditDraft}
            blocked={access.blocked()}
            blockedTeams={access.blockedTeams()}
            accessNote={access.accessNote()}
            setAccessNote={access.setAccessNote}
            accessBusy={access.accessBusy()}
            askAdmins={access.askAdmins}
            grantAccess={access.grantAccess}
            setBlocked={access.setBlocked}
            setBlockedTeams={access.setBlockedTeams}
            accessDelegation={props.accessDelegation}
            isWsAdmin={props.isWsAdmin}
            markdownContext={markdownContext}
            onBodyClick={onBodyClick}
            onBodyHover={onBodyHover}
          />
        </Show>
      </Tabs>
    </>
  );
}
