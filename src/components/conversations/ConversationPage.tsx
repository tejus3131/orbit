// One direct message or channel, in the middle of the frame (ADR-0054). The
// list and the text box are the board chat's.
import { Title } from '@solidjs/meta';
import { useLocation, useNavigate } from '@solidjs/router';
import { For, Show, createEffect, createMemo, untrack } from 'solid-js';

import { getMe, type MeProfile } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { chatRowKey } from '../../lib/chat-rows';
import type { Conversation } from '../../lib/conversations/api';
import { openConversationDialog } from '../../lib/conversations/dialogs';
import {
  conversationById,
  conversationTitle,
  conversationsAnswered,
} from '../../lib/conversations/store';
import { namePage } from '../../lib/nav/page-name';
import { withPanel } from '../../lib/nav/panel';
import { copyMessageLink } from '../../lib/nav/share-link';
import { openTalk } from '../../lib/open-scopes';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import { createChatChips } from '../board/chat/chips';
import { Composer } from '../board/chat/Composer';
import { MessageList } from '../board/chat/MessageList';
import { createChatMessages } from '../board/chat/messages';
import { createChatScroll } from '../board/chat/scroll';
import { SendFailure } from '../board/SendFailure';
import { StatusPage } from '../StatusPage';
import { Button } from '../ui/Button';
import { PageLoading } from '../ui/Feedback';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';
import { EmptyState } from '../ui/States';
import { conversationItems, join, levelItems } from './actions';
import { ConversationMark } from './ConversationMark';
import { conversationSource } from './source';
import { createWorkspaceWords } from './workspace-words';

/** The messages keep to the middle of a wide page; the page itself scrolls. */
const MIDDLE = 'px-[max(1rem,calc(50%-26rem))]!';

export function ConversationPage(props: { workspaceId: string; id: string }) {
  // Here, not in the open conversation: that one waits for it, and would ask
  // anew each time it is made.
  const me = createMemo(() => getMe());
  const offline = useOffline();
  const found = () => {
    const one = conversationById(props.id);
    return one?.workspace_id === props.workspaceId ? one : undefined;
  };
  namePage(
    () => props.id,
    () => {
      const one = found();
      return one && conversationTitle(one);
    },
  );
  return (
    <main class="flex flex-col overflow-hidden!">
      <Title>{`${found() ? conversationTitle(found()!) : 'Conversation'} - ${brand.name}`}</Title>
      <Show
        when={found()?.id}
        keyed
        fallback={
          <Show
            when={conversationsAnswered()}
            fallback={
              <Show when={offline()} fallback={<PageLoading />}>
                <EmptyState
                  icon="wifi-slash"
                  title="This conversation needs a connection"
                  body="It is not saved on this device yet."
                />
              </Show>
            }
          >
            <StatusPage
              variant="404"
              message="This conversation doesn't exist, or you are not in it."
            />
          </Show>
        }
      >
        {(id) => <OpenConversation id={id} first={untrack(found)!} me={me} />}
      </Show>
    </main>
  );
}

function OpenConversation(props: { id: string; first: Conversation; me: () => MeProfile | null }) {
  const offline = useOffline();
  const location = useLocation();
  const navigate = useNavigate();
  const me = () => props.me();
  // Taken out of it a moment ago: what was there stays until the page changes.
  const one = createMemo<Conversation>((last) => conversationById(props.id) ?? last ?? props.first);
  const words = createWorkspaceWords(() => one().workspace_id);
  const myId = () => me()?.id ?? null;
  const mayWrite = () => one().joined && (one().access === 'post' || one().access === 'manage');

  createEffect(
    () => props.id,
    (id) => openTalk(id),
  );

  const chat = createChatMessages(
    {
      get boardId() {
        return props.id;
      },
      get canEdit() {
        return mayWrite();
      },
      get myId() {
        return myId();
      },
      get myAvatar() {
        return me()?.avatar_url ?? null;
      },
      get myName() {
        return me()?.display_name ?? me()?.email ?? 'You';
      },
    },
    conversationSource(one),
    { checkBlocked: () => {}, showAccessNote: (message) => showToast({ message }) },
  );

  let scroller: HTMLDivElement | undefined;
  let reveal: ((index: number) => void) | undefined;
  const { land } = createChatScroll({
    scroller: () => scroller,
    rows: chat.messages,
    newestKey: () => {
      const newest = chat.messages().at(-1);
      return newest ? chatRowKey(newest) : null;
    },
    anchorId: () => new URLSearchParams(location.search).get('chat'),
    rowSelector: (id) => `[data-msg-id="${id}"]`,
    loadEarlier: chat.loadEarlier,
    noMoreEarlier: chat.noMoreEarlier,
    reveal: (index) => reveal?.(index),
  });

  /** A card opens beside the conversation. */
  const openCard = (
    card: { id: string; board_id: string } | undefined,
    anchor?: { commentId?: string },
  ) => {
    if (!card) return;
    const to = withPanel(location.pathname, location.search, card.board_id, { card: card.id });
    navigate(anchor?.commentId ? `${to}&comment=${anchor.commentId}` : to);
  };
  const chips = createChatChips(
    {
      get channelId() {
        return props.id;
      },
      get workspaceId() {
        return one().workspace_id;
      },
      get workspaceBoards() {
        return words.boards();
      },
      cards: [],
      get crossCards() {
        return words.cards();
      },
      onOpenCardRef: (number) => openCard(words.cards().find((card) => card.number === number)),
      onOpenCrossCard: (id, anchor) =>
        openCard(
          words.cards().find((card) => card.id === id),
          anchor,
        ),
    },
    land,
  );

  const readOnly = () => (
    <div class="flex flex-wrap items-center justify-center gap-orb-3 text-orb-md text-orb-text-2">
      <Show
        when={one().kind === 'channel' && !one().archived}
        fallback={
          <p>
            {one().archived
              ? 'This channel is archived. It can only be read.'
              : 'Nobody else is left in this conversation.'}
          </p>
        }
      >
        <p>You are reading a channel you have not joined.</p>
        <Button size="sm" onClick={() => void join(one())}>
          Join channel
        </Button>
      </Show>
    </div>
  );

  return (
    <>
      <header class="flex min-h-12 shrink-0 items-center gap-orb-2 border-b border-orb-line px-orb-4 py-orb-1">
        <ConversationMark of={one()} size={24} />
        <div class="min-w-0 flex-1">
          <h1 class="truncate text-orb-base font-semibold text-orb-text">
            <Show when={one().kind === 'dm'} fallback={one().name}>
              <For each={one().people ?? []} keyed={(person) => person.person_id}>
                {(person, at) => (
                  <>
                    <Show when={at() > 0}>, </Show>
                    <span data-user-id={person().account_id ?? undefined}>{person().name}</span>
                  </>
                )}
              </For>
            </Show>
          </h1>
          <Show when={one().topic}>
            <p class="truncate text-orb-sm text-orb-text-2" title={one().topic}>
              {one().topic}
            </p>
          </Show>
        </div>
        <Show when={!offline()}>
          <Show when={one().kind === 'channel'}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openConversationDialog({ kind: 'people', id: props.id })}
            >
              People
            </Button>
          </Show>
          <Show when={one().joined}>
            <Menu
              variant="ghost"
              size="sm"
              label="What you are told about"
              button={<Icon name="bell" />}
              title="Tell me about"
              items={levelItems(one())}
            />
          </Show>
          <Menu
            variant="ghost"
            size="sm"
            label="Conversation actions"
            button={<Icon name="dots-three" />}
            items={conversationItems(one())}
          />
        </Show>
      </header>

      <MessageList
        class={MIDDLE}
        empty={
          one().kind === 'dm'
            ? 'Only the people named above can read what is written here.'
            : 'Nothing here yet. Say hello.'
        }
        engine={chat.engine}
        messages={chat.messages()}
        loadingEarlier={chat.loadingEarlier()}
        noMoreEarlier={chat.noMoreEarlier()}
        loadEarlier={chat.loadEarlier}
        scrollerRef={(el) => (scroller = el)}
        revealRef={(fn) => (reveal = fn)}
        canEdit={mayWrite()}
        startReply={chat.setAnswering}
        copyLink={(id) =>
          void copyMessageLink(id, {
            boardId: null,
            cardId: null,
            channelId: props.id,
            workspaceId: one().workspace_id,
          })
        }
        onOpenQuote={land}
        myId={myId()}
        members={words.members()}
        teams={words.teams()}
        cards={[]}
        crossCards={words.cards()}
        workspaceBoards={words.boards()}
        workspaceTags={words.tags()}
        workspaceId={one().workspace_id}
        canEditMsg={chat.canEditMsg}
        canDeleteMsg={chat.canDeleteMsg}
        editingKey={chat.editingKey()}
        editDraft={chat.editDraft()}
        setEditDraft={chat.setEditDraft}
        setEditingId={chat.setEditingId}
        setEditingKey={chat.setEditingKey}
        saveEdit={chat.saveEdit}
        filesTo={{ channelId: props.id }}
        startEdit={chat.startEdit}
        askDelete={chat.askDelete}
        markdownContext={chips.markdownContext}
        onBodyClick={chips.onBodyClick}
      />

      <div class={['shrink-0 border-t border-orb-line py-3', MIDDLE]}>
        <SendFailure engine={chat.engine} />
        <Composer
          canEdit={mayWrite()}
          readOnly={readOnly()}
          members={words.members()}
          teams={words.teams()}
          cards={[]}
          crossCards={words.cards()}
          workspaceTags={words.tags()}
          workspaceId={one().workspace_id}
          workspaceBoards={words.boards()}
          filesTo={{ channelId: props.id }}
          to={conversationTitle(one())}
          draft={chat.draft()}
          setDraft={chat.setDraft}
          post={chat.post}
          answering={chat.answering()}
          messages={chat.messages()}
          dropReply={() => chat.setAnswering(null)}
          myId={myId()}
        />
      </div>
    </>
  );
}
