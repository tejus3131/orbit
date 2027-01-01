// Extracted from the board route (phase 6), then split into ./chat/
// (card #137): a panel is its own module so the route stays a wiring
// file (L5 rule 6). This entry keeps every signal/effect/engine so
// ownership, creation order, and reactivity stay exactly what they
// were when it was one file — the pieces under ./chat/ are hooks and
// render-only panels it composes.
import type { BoardChatProps } from './chat/types';
import { SendFailure } from './SendFailure';
import { createBoardChatMentionAccess } from './chat/mention-access';
import { createChatMessages } from './chat/messages';
import { boardSource } from './chat/source';
import { createChatScroll } from './chat/scroll';
import { createChatChips } from './chat/chips';
import { chatRowKey } from '../../lib/chat-rows';
import { copyMessageLink } from '../../lib/nav/share-link';
import { MessageList } from './chat/MessageList';
import { AccessPanel } from './chat/AccessPanel';
import { Composer } from './chat/Composer';

/**
 * The board-level chat — the card drawer's comment experience, lifted to
 * the whole board: live messages, avatars, own-vs-others bubbles, and
 * the same @mention surface (people + teams) in the composer. Embedded
 * in the board's side panel (the shell owns the chrome and the tabs).
 */
export function BoardChat(props: BoardChatProps) {
  const access = createBoardChatMentionAccess(props);
  const messages = createChatMessages(props, boardSource(props), {
    checkBlocked: access.checkBlocked,
    showAccessNote: access.showAccessNote,
  });
  // Auto-follow, and landing on one message (the ?chat= address, a quote).
  let scroller: HTMLDivElement | undefined;
  let reveal: ((index: number) => void) | undefined;
  const { land } = createChatScroll({
    scroller: () => scroller,
    rows: messages.messages,
    newestKey: () => {
      const list = messages.messages();
      const newest = list[list.length - 1];
      return newest ? chatRowKey(newest) : null;
    },
    anchorId: () => props.anchorMessageId(),
    rowSelector: (id) => `[data-msg-id="${id}"]`,
    loadEarlier: messages.loadEarlier,
    noMoreEarlier: messages.noMoreEarlier,
    reveal: (index) => reveal?.(index),
  });
  const chips = createChatChips(props, land);

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <MessageList
        engine={messages.engine}
        messages={messages.messages()}
        loadingEarlier={messages.loadingEarlier()}
        noMoreEarlier={messages.noMoreEarlier()}
        loadEarlier={messages.loadEarlier}
        scrollerRef={(el) => (scroller = el)}
        revealRef={(fn) => (reveal = fn)}
        canEdit={props.canEdit}
        startReply={messages.setAnswering}
        copyLink={(id) => void copyMessageLink(id, { boardId: props.boardId, cardId: null })}
        onOpenQuote={land}
        myId={props.myId}
        members={props.members}
        teams={props.teams}
        cards={props.cards}
        crossCards={props.crossCards}
        workspaceBoards={props.workspaceBoards}
        workspaceTags={props.workspaceTags}
        workspaceId={props.workspaceId}
        board={{ id: props.boardId, name: props.boardName }}
        canEditMsg={messages.canEditMsg}
        canDeleteMsg={messages.canDeleteMsg}
        editingKey={messages.editingKey()}
        editDraft={messages.editDraft()}
        setEditDraft={messages.setEditDraft}
        setEditingId={messages.setEditingId}
        setEditingKey={messages.setEditingKey}
        saveEdit={messages.saveEdit}
        filesTo={{ boardId: props.boardId }}
        startEdit={messages.startEdit}
        askDelete={messages.askDelete}
        markdownContext={chips.markdownContext}
        onBodyClick={chips.onBodyClick}
      />

      <div class="shrink-0 border-t border-orb-line px-4 py-3">
        <AccessPanel
          blocked={access.blocked()}
          blockedTeams={access.blockedTeams()}
          accessNote={access.accessNote()}
          setAccessNote={access.setAccessNote}
          accessBusy={access.accessBusy()}
          accessDelegation={props.accessDelegation}
          isWsAdmin={props.isWsAdmin}
          grantAccess={access.grantAccess}
          askAdmins={access.askAdmins}
          setBlocked={access.setBlocked}
          setBlockedTeams={access.setBlockedTeams}
        />

        <SendFailure engine={messages.engine} />
        <Composer
          canEdit={props.canEdit}
          members={props.members}
          teams={props.teams}
          cards={props.cards}
          crossCards={props.crossCards}
          workspaceTags={props.workspaceTags}
          workspaceId={props.workspaceId}
          workspaceBoards={props.workspaceBoards}
          filesTo={{ boardId: props.boardId }}
          board={{ id: props.boardId, name: props.boardName }}
          to={props.boardName}
          draft={messages.draft()}
          setDraft={messages.setDraft}
          post={messages.post}
          answering={messages.answering()}
          messages={messages.messages()}
          dropReply={() => messages.setAnswering(null)}
          myId={props.myId}
        />
      </div>
    </div>
  );
}
