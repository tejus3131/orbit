// Extracted from the board route (card #137): the board page's UI state —
// deep links, the drag-and-drop machinery (heartbeat + auto-scroll), the
// drawer/hover/cross-board signals, the collapse + panel-width
// preferences, and the chat unread dot. The engine-op closures (addCard,
// moveCard, …) are plain functions and live in create-board-ops.ts; the
// panel + chat blocks at the bottom must share this scope with the
// deep-link effects (they call switchPanel), so they stayed here.
// Called synchronously from the route's setup, so every signal/effect/
// memo keeps its owner and creation order.
import { createHoverCard } from '../../../lib/hover-card';
import { installMouseDrag } from '../../../lib/mouse-drag';
import { useLocation, useNavigate, type RouteProps } from '@solidjs/router';
import { createEffect, createSignal, onCleanup, onSettled, untrack } from 'solid-js';

import {
  boardChatStamp,
  stampBoardChatSeen,
  hydrateBoardChatSeen,
} from '../../../lib/board-chat-seen';
import { cachePut, cancellable, cancelSignal, type CancellableStream } from '../../../lib/cache';
import {
  getCrossBoardCards,
  getWorkspaceBoardList,
  type BoardMessageRow,
  type CrossCard,
} from '../../../lib/boards';
import { boardTopicArm } from '../../../lib/rt/topic-arm';
import type { TopicComposite } from '../../../lib/board-slices';
import { markBoardNotificationsSeen } from '../../../lib/notifications';
import { settleNotifCardJourney } from '../../../lib/notif-journey';
import { openBoardChat } from '../../../lib/open-scopes';
import { createPanelWidth } from '../../../lib/panel-width';
import { closePanel, panelOf, withPanel } from '../../../lib/nav/panel';
import { grantGrowsBoardContext } from '../../../lib/workspace-ops';
import type { BoardSync } from './create-board-sync';
import type { WorkspaceSync } from './create-workspace-sync';

/** What the side panel can show when no card is open in it. */
export type BoardTab = 'chat' | 'settings' | 'needs';

export function createBoardUi(
  props: RouteProps<'/w/:workspaceId/b/:boardId'>,
  sync: BoardSync,
  ws?: WorkspaceSync,
  /** A panel beside another page has not "opened" its board. */
  options: { embedded?: boolean } = {},
) {
  const { boardLive, view, me, presence } = sync;

  // What the right panel holds lives in the address (ADR-0036): this board
  // reads its own share of it, and opening or closing is a navigation.
  const location = useLocation();
  const navigate = useNavigate();
  const mine = () => {
    const open = panelOf(location.pathname, location.search);
    return open?.boardId === props.params.boardId ? open : null;
  };
  const show = (
    open: { card?: string; chat?: string; settings?: boolean; needs?: boolean },
    replace = false,
  ) => {
    const target = withPanel(location.pathname, location.search, props.params.boardId, open);
    if (target !== location.pathname + location.search) navigate(target, { replace });
  };
  const close = () => closePanel(location.pathname, location.search, (to) => navigate(to));
  // A UUID names the message to land on; anything else just opens the chat.
  const chatAnchor = () => {
    const chat = mine()?.chat ?? null;
    return chat && /^[0-9a-f-]{36}$/i.test(chat) ? chat : null;
  };

  // Opening the board = seeing its board-level rows (access notes): they
  // auto-mark read the moment the page renders.
  createEffect(
    () => view().board.id,
    (id) => {
      if (id && !options.embedded) void markBoardNotificationsSeen(id).catch(() => {});
    },
  );

  const [dragging, setDragging] = createSignal<string | null>(null);
  /** The list being dragged by its header. */
  const [draggingList, setDraggingList] = createSignal<string | null>(null);
  const [dropHint, setDropHint] = createSignal<{ listId: string; index: number } | null>(null);
  /** The dragged card's height — the ghost opens exactly that much space. */
  const [dragHeight, setDragHeight] = createSignal<number | null>(null);
  /** The card the next tick's delayed hide belongs to (drag image timing). */
  let pendingDragCard: string | null = null;
  /** The dragged card's home slot — broadcast at dragstart so peers lift
   *  the card straight into its preview at the original spot, letting the
   *  source card stay hidden for the WHOLE drag (one representation, even
   *  while the hover travels other lists). */
  let dragHomeSlot: { listId: string; index: number } | null = null;

  // A resting pointer sends no hover broadcasts, and the relay expires
  // silent drags after 4s — so a long drag would drop its peer ghost
  // mid-flight. A 2s heartbeat re-broadcasts the current drag state:
  // peers keep the ghost (and the source card's ring) alive as long as
  // the mover still holds the card; when the tab closes, the heartbeat
  // dies with it and the relay expires the drag the usual way.
  let dragHeartbeat: ReturnType<typeof setInterval> | null = null;
  const stopHeartbeat = () => {
    if (dragHeartbeat) {
      clearInterval(dragHeartbeat);
      dragHeartbeat = null;
    }
  };
  const startHeartbeat = () => {
    dragHeartbeat ??= setInterval(() => {
      const cardId = dragging();
      if (!cardId) {
        stopHeartbeat();
        return;
      }
      const hint = dropHint() ?? dragHomeSlot;
      const name = me()?.display_name || 'Someone';
      if (hint) {
        presence.broadcastDragHover(cardId, name, dragHeight(), hint.listId, hint.index);
      } else {
        presence.broadcastDrag(cardId, name, dragHeight());
      }
    }, 2000);
  };
  onSettled(() => stopHeartbeat);

  // The mover's hover slot broadcasts to peers (deduped by the dropHint
  // setter — one message per real slot crossing): they see the ghost
  // glide exactly where the mover points, no scrolling on their side.
  createEffect(
    () => ({
      hint: dropHint(),
      cardId: dragging(),
      name: me()?.display_name || 'Someone',
      height: dragHeight(),
    }),
    ({ hint, cardId, name, height }) => {
      if (!cardId || !hint) return;
      presence.broadcastDragHover(cardId, name, height, hint.listId, hint.index);
    },
  );

  // ── auto-scroll while dragging (board card #50) ─────────────────────────
  // Both axes: the horizontal board scroller and the hovered column's
  // vertical scroller scroll at their edges. The pointer rides in a plain
  // variable (the rAF loop makes no reactive reads); the loop lives
  // exactly as long as the drag does.
  let dragPoint: { x: number; y: number } | null = null;
  onSettled(() => installMouseDrag());
  onSettled(() => {
    const onDragOver = (event: DragEvent) => {
      if (dragging() || draggingList()) dragPoint = { x: event.clientX, y: event.clientY };
    };
    document.addEventListener('dragover', onDragOver);
    return () => document.removeEventListener('dragover', onDragOver);
  });
  createEffect(
    () => ({ card: dragging(), list: draggingList() }),
    ({ card, list }) => {
      if (!card && !list) return;
      const EDGE = 90;
      const SPEED = 18;
      const step = () => {
        const point = dragPoint;
        if (point) {
          const board = document.querySelector<HTMLElement>('[data-board-scroll]');
          if (board) {
            const rect = board.getBoundingClientRect();
            // Only while the pointer sits in the board's vertical band.
            if (point.y > rect.top - 60 && point.y < rect.bottom + 60) {
              if (point.x - rect.left < EDGE) board.scrollLeft -= SPEED;
              else if (rect.right - point.x < EDGE) board.scrollLeft += SPEED;
            }
          }
          // A list only looks for a place on the board: the cards stand still.
          const column =
            card &&
            document
              .elementFromPoint(point.x, point.y)
              ?.closest<HTMLElement>('[data-column]')
              ?.querySelector<HTMLElement>('[data-cards-scroll]');
          if (column) {
            const rect = column.getBoundingClientRect();
            if (point.y - rect.top < EDGE) column.scrollTop -= SPEED;
            else if (rect.bottom - point.y < EDGE) column.scrollTop += SPEED;
          }
        }
        raf = requestAnimationFrame(step);
      };
      let raf = requestAnimationFrame(step);
      return () => cancelAnimationFrame(raf);
    },
  );

  // Detail hover cards over @mentions and #citations.
  const { hover, setHover, cardRef: hoverCardRef } = createHoverCard();
  // Cross-board reference targets — every card the viewer can reach
  // outside this board. Feeds the # menu's cross-card chips AND the
  // accessibleCardIds privacy gate, so it must be loaded with the BOARD,
  // not lazily on the first drawer open (a viewer who never opens the
  // drawer would see every cross-board chip as "private card").
  // Keyed by workspace id (a stale list would gate the wrong cards);
  // a failed load retries (capped), like the board list.
  const [crossCardsFor, setCrossCardsFor] = createSignal<{
    wsId: string | null;
    cards: CrossCard[];
  }>({ wsId: null, cards: [] });
  const crossCards = () => crossCardsFor().cards;
  const [crossCardsRetry, setCrossCardsRetry] = createSignal(0);
  createEffect(
    () => [view().board.workspace_id, crossCardsFor().wsId, crossCardsRetry()] as const,
    ([wsId, held]) => {
      if (!wsId || held === wsId) return;
      let alive = true;
      void getCrossBoardCards(wsId)
        .then((cards) => {
          // A grant-path re-read (below) may land first for this
          // workspace; the slower initial (pre-grant) answer must not
          // overwrite it and re-lock the unlocked chips.
          if (alive && view().board.workspace_id === wsId && crossCardsFor().wsId !== wsId) {
            setCrossCardsFor({ wsId, cards });
          }
        })
        .catch(() => {
          if (alive && crossCardsRetry() < 3)
            setTimeout(() => setCrossCardsRetry((n) => n + 1), 2000);
        });
      return () => {
        alive = false;
      };
    },
  );
  // The workspace's boards, for the composer's # menu (cross-board
  // citations → board backlinks). RLS: only boards this viewer can see.
  // Keyed by workspace id: navigating to another workspace's board in
  // the same session must not serve the OLD workspace's list — and a
  // failed load retries on the next effect run instead of caching empty.
  const [workspaceBoardsFor, setWorkspaceBoardsFor] = createSignal<{
    wsId: string | null;
    boards: { id: string; name: string }[];
  }>({
    wsId: null,
    boards: [],
  });
  const workspaceBoards = () => workspaceBoardsFor().boards;
  // A failed load retries (capped) instead of leaving the menu without
  // cross-board chips until a full reload.
  const [boardListRetry, setBoardListRetry] = createSignal(0);
  createEffect(
    () => [view().board.workspace_id, workspaceBoardsFor().wsId, boardListRetry()] as const,
    ([wsId, held]) => {
      if (!wsId || held === wsId) return;
      let alive = true;
      void getWorkspaceBoardList(wsId)
        .then((boards) => {
          // A grant-path reconcile (below) may land first for this
          // workspace; the slower initial (pre-grant) answer must not
          // overwrite it and re-lock the unlocked board chips.
          if (alive && view().board.workspace_id === wsId && workspaceBoardsFor().wsId !== wsId) {
            setWorkspaceBoardsFor({ wsId, boards });
          }
        })
        .catch(() => {
          if (alive && boardListRetry() < 3) {
            setTimeout(() => setBoardListRetry((n) => n + 1), 2000);
          }
        });
      return () => {
        alive = false;
      };
    },
  );
  // #123 — an access revocation aimed at this viewer prunes the lock
  // context in-frame: the revoked board leaves the board list (its chips
  // re-lock, the # menu loses it) and its cards leave the cross-board
  // set (their chips re-lock too). The lists were one-shot RLS reads, so
  // without this a revoked board's NAME stayed visible — the leak the
  // locked chips exist to prevent.
  createEffect(
    () => ws?.accessRevoked() ?? null,
    (revoked) => {
      if (!revoked) return;
      setWorkspaceBoardsFor((current) => ({
        ...current,
        boards: current.boards.filter((board) => board.id !== revoked.boardId),
      }));
      setCrossCardsFor((current) => ({
        ...current,
        cards: current.cards.filter((card) => card.board_id !== revoked.boardId),
      }));
    },
  );
  // #123 — the grant half: when the workspace detail's live board set
  // GROWS (a grant just made this viewer able to see a board they
  // couldn't — their workspace stream hears their own board_access row
  // under RLS and re-reads the detail), the lock context reconciles to
  // it in-frame: the granted board's name joins the board list (its
  // chips unlock, the # menu gains it) with zero fetches — the rows rode
  // the already-open websocket — and the cross-board card set re-reads
  // ONCE per growth, because its rows were RLS-hidden from this viewer
  // until the grant (their first lawful read, not a stale refetch). The
  // durable stream carries the grant to exactly the affected viewer, so
  // every grant path (drawer, mention, bell) lands here without an extra
  // verdict on the relay. Growth-only by design: removal is the revoke
  // prune above's job — reconciling removals against the detail would
  // fight the stale-while-revalidate cache (a cached detail older than
  // the one-shot lists would wrongly re-lock live chips until the fresh
  // detail lands).
  createEffect(
    () => {
      const wsId = view().board.workspace_id;
      const context = workspaceBoardsFor();
      if (!wsId || context.wsId !== wsId) return null; // the one-shot fetch owns the initial load
      const boards = grantGrowsBoardContext(context.boards, ws?.wsEngine.view().boards ?? []);
      return boards && { wsId, boards };
    },
    (grown) => {
      if (!grown) return;
      setWorkspaceBoardsFor(grown);
      const { wsId } = grown;
      // Not tied to this effect's next run: the write above causes one.
      void getCrossBoardCards(wsId)
        .then((cards) => {
          if (view().board.workspace_id === wsId) setCrossCardsFor({ wsId, cards });
        })
        .catch(() => {});
    },
  );
  // The clicked card's client_op: the drawer re-resolves the card when the
  // provisional row (temp id) swaps for the durable echo (different id).
  const [opened, setOpened] = createSignal<{ id: string; op: string | null } | null>(null);
  // The address may name a card that has not loaded, or never will: the
  // drawer opens once the card is on the board, and then stays even if the
  // card leaves it (finished, or its temp row swapped).
  const [known, setKnown] = createSignal<string | null>(null);
  createEffect(
    () => {
      const wanted = mine()?.card ?? null;
      const card = wanted ? view().cards.find((c) => c.id === wanted) : undefined;
      return { wanted, op: card ? (card.client_op ?? null) : undefined };
    },
    ({ wanted, op }) => {
      if (!wanted) return void setKnown(null);
      if (op === undefined) return;
      setOpened((current) => (current?.id === wanted ? current : { id: wanted, op }));
      setKnown(wanted);
      // The notification journey's settle (card #139): the drawer opening
      // for the armed card ends the notif-card-open mark.
      settleNotifCardJourney(wanted);
    },
  );
  const openCardId = () => {
    const wanted = mine()?.card ?? null;
    if (!wanted) return null;
    // On the board already: open in the same frame, not once `known` settles.
    if (known() === wanted || view().cards.some((c) => c.id === wanted)) return wanted;
    // The address just swapped a temp id for the durable one: same card.
    const op = opened()?.op;
    return op && view().cards.some((c) => c.id === wanted && c.client_op === op) ? wanted : null;
  };
  const openCardOp = () => {
    const id = openCardId();
    if (!id) return null;
    if (opened()?.id === id) return opened()!.op;
    return view().cards.find((c) => c.id === id)?.client_op ?? null;
  };
  const openCard = (id: string, clientOp: string | null) => {
    setOpened({ id, op: clientOp });
    show({ card: id });
  };
  const setOpenCardId = (id: string | null) => (id ? show({ card: id }) : close());
  /** The open card's CURRENT id — provisional rows swap for their durable
   *  echo (different id, same client_op); this survives the swap. */
  const openCardResolvedId = (): string => {
    const id = openCardId() ?? '';
    if (view().cards.some((c) => c.id === id)) return id;
    const op = openCardOp();
    const byOp = op ? view().cards.find((c) => c.client_op === op) : undefined;
    return byOp?.id ?? id;
  };
  // A card opened as it was created is in the address by its temp id;
  // swap in the durable one so reload, back and a shared link work.
  createEffect(
    () => {
      const wanted = mine()?.card ?? null;
      const now = wanted ? openCardResolvedId() : '';
      return now && now !== wanted ? now : null;
    },
    (id) => {
      if (!id) return;
      const query = new URLSearchParams(location.search);
      query.set('card', id);
      navigate(`${location.pathname}?${query}`, { replace: true });
    },
  );
  // The board the form was opened on: this page outlives a move to another.
  const [newCard, setNewCard] = createSignal<{ boardId: string; listId?: string } | null>(null);
  const [renamingBoard, setRenamingBoard] = createSignal(false);

  // The shared panel's user-set width (per-device, localStorage).
  const panelWidth = createPanelWidth();
  /** The inline style both panel asides use when the user has resized. */
  const panelStyle = () => {
    const w = panelWidth.width();
    return w === null ? {} : { width: `${w}px` };
  };

  // ── per-device list collapse (localStorage — a preference, not data) ──
  const collapsedKey = () => `orb-collapsed-lists:${props.params.boardId}`;
  const [collapsedLists, setCollapsedLists] = createSignal<Set<string>>(new Set());
  onSettled(() => {
    try {
      const raw = localStorage.getItem(collapsedKey());
      if (raw) setCollapsedLists(new Set(JSON.parse(raw) as string[]));
    } catch {
      // fresh start on corrupt storage
    }
  });
  const toggleListCollapse = (listId: string) => {
    setCollapsedLists((current) => {
      const next = new Set(current);
      if (next.has(listId)) next.delete(listId);
      else next.add(listId);
      try {
        localStorage.setItem(collapsedKey(), JSON.stringify([...next]));
      } catch {
        // private mode — the toggle still works for this visit
      }
      return next;
    });
  };

  // (The engine-op closures — addCard, moveCard, toggleResolve, the list
  // and board renames — are plain functions with no reactive state of
  // their own; they live in create-board-ops.ts.)

  // ── board settings: who's in, who can do what ─────────────────────────
  // One side panel, its tabs — full height either way.
  // Switching tabs updates the step; opening adds one.
  const panel = (): BoardTab | null => {
    const open = mine();
    if (!open || open.card) return null;
    return open.chat ? 'chat' : open.settings ? 'settings' : 'needs';
  };
  const switchPanel = (tab: BoardTab | null) => {
    if (!tab) return close();
    setHover(null);
    show(tab === 'chat' ? { chat: '1' } : { [tab]: true }, panel() !== null);
  };
  const setPanel = switchPanel;
  const openPanel = (tab: BoardTab) => switchPanel(panel() === tab ? null : tab);
  // While the chat tab is open, this board is "on screen": its fresh
  // mention/chat rows are quietly read instead of toasting.
  createEffect(
    () => (panel() === 'chat' ? props.params.boardId : null),
    (boardId) => {
      if (!boardId) return;
      const release = openBoardChat(boardId);
      // Stamp the latest message the channel has DELIVERED (server
      // clock) — never the client's wall clock, which could run fast
      // and permanently swallow future messages into "seen".
      stampChatSeen(untrack(latestChatInstant));
      setChatUnread(0);
      return release;
    },
  );

  // ── board chat unread: a dot on the 💬 button while the panel is shut.
  // The panel + this counter share ONE live query channel. The stamp is
  // server-backed and, crucially, only ever advances to a KNOWN MESSAGE
  // instant (created_at — server clock): a fast client clock can't push
  // it into the future, where it would swallow yet-unseen messages on
  // every device forever (the stamp is monotonic server-side).
  const chatStamp = () => boardChatStamp(props.params.boardId);
  const stampChatSeen = (latest: number) => stampBoardChatSeen(props.params.boardId, latest);
  const [chatUnread, setChatUnread] = createSignal(0);
  /** The latest message instant the channel has delivered (server clock). */
  const [latestChatInstant, setLatestChatInstant] = createSignal(0);
  const chatLatest = (list: { created_at: string }[]): number =>
    list.length > 0 ? +new Date(list[list.length - 1]!.created_at) : 0;
  const applyChatList = (list: BoardMessageRow[]) => {
    // The board-open chat channel keeps the cache warm even with the
    // panel closed — opening the chat then paints the latest page
    // instantly and the live value verifies it.
    cachePut(`board-chat:${props.params.boardId}`, list);
    setLatestChatInstant(chatLatest(list));
    if (panel() === 'chat') {
      stampChatSeen(chatLatest(list));
      setChatUnread(0);
    } else {
      setChatUnread(
        list.filter((row) => !row.deleted_at && +new Date(row.created_at) > chatStamp()).length,
      );
    }
  };
  // #241 — the chat dot owns its subscription to the shared board topic:
  // it is one of the channel's refcounted subscribers (the board engine
  // and the chat panel hold their own), and a raw for-await parks on the
  // quiet channel forever — leaving the route without this cancel kept
  // the wire open after every board visit.
  let chatDotOwned: CancellableStream<TopicComposite> | null = null;
  let chatDotDisposed = false;
  onCleanup(() => {
    chatDotDisposed = true;
    chatDotOwned?.cancel();
  });
  onSettled(() => {
    // Hydrate the server-side read state (#43) WITHOUT holding the chat
    // channel hostage: the channel starts at once, and the count
    // re-runs against the last list once the server stamp lands.
    let lastChatList: BoardMessageRow[] | null = null;
    void hydrateBoardChatSeen(props.params.boardId)
      .then(() => {
        if (lastChatList) applyChatList(lastChatList);
      })
      .catch(() => {});
    void (async () => {
      try {
        // The adopt point (#241): the route may leave while the query
        // resolves — nothing will ever pull that iterable; close it.
        // Card #290 — the topic arm: the v2 hub's composite in the
        // browser (the transport's rows via the board engine's one
        // socket); the same v1 liveQuery handle for the server render.
        // The dot's cancel cascade fires the arm's signal either way.
        const dotSignal = cancelSignal();
        const stream = cancellable(
          await boardTopicArm(props.params.boardId, (id) => boardLive(id), dotSignal),
          () => dotSignal.fire(),
        );
        if (chatDotDisposed) {
          stream.cancel();
          return;
        }
        chatDotOwned = stream;
        // Phase 4 (ADR-3): the chat dot rides the board TOPIC's composite —
        // one connection per viewer per board, shared with the board
        // engine and the chat panel (liveQuery dedupes by name+args).
        for await (const composite of stream) {
          lastChatList = composite.chat;
          applyChatList(composite.chat);
        }
      } catch {
        // the chat panel still works without the dot
      }
    })();
  });

  /** Stop the drag and clear its local state — the sequence every drag
   *  exit runs (dragend and drop share it; onDragEnd adds the peers'
   *  ghost-clearing broadcast on top). */
  const finishDrag = () => {
    stopHeartbeat();
    pendingDragCard = null;
    dragHomeSlot = null;
    setDragging(null);
    setDropHint(null);
    setDragHeight(null);
  };
  const onDragStart = (cardId: string, height: number) => {
    setDragHeight(height);
    // Broadcast the card's home slot immediately — peers see
    // the preview at the card's original spot from the first
    // message, so the source can hide for the entire drag
    // without a vanish gap.
    const source = view().cards.find((c) => c.id === cardId);
    const homeIndex = source
      ? view()
          .cards.filter((c) => c.list_id === source.list_id)
          .findIndex((c) => c.id === cardId)
      : -1;
    dragHomeSlot = source && homeIndex >= 0 ? { listId: source.list_id, index: homeIndex } : null;
    const name = me()?.display_name || 'Someone';
    if (dragHomeSlot) {
      presence.broadcastDragHover(cardId, name, height, dragHomeSlot.listId, dragHomeSlot.index);
    } else {
      presence.broadcastDrag(cardId, name, height);
    }
    // The browser snapshots the drag image as dragstart
    // completes — hiding the source in the same tick yields
    // a blank preview, so the hide lands one frame late.
    pendingDragCard = cardId;
    setTimeout(() => {
      if (pendingDragCard === cardId) setDragging(cardId);
    }, 0);
    startHeartbeat();
  };
  const onDragEnd = () => {
    finishDrag();
    presence.broadcastDrag(null, '', null);
  };

  return {
    chatAnchor,
    dragging,
    draggingList,
    setDraggingList,
    dropHint,
    dragHeight,
    setDropHint,
    openCardId,
    setOpenCardId,
    hover,
    setHover,
    hoverCardRef,
    crossCards,
    workspaceBoards,
    openCardOp,
    openCard,
    openCardResolvedId,
    newCard,
    setNewCard,
    renamingBoard,
    setRenamingBoard,
    panelWidth,
    panelStyle,
    collapsedLists,
    toggleListCollapse,
    panel,
    setPanel,
    switchPanel,
    openPanel,
    chatUnread,
    setChatUnread,
    onDragStart,
    onDragEnd,
    finishDrag,
  };
}

export type BoardUi = ReturnType<typeof createBoardUi>;
