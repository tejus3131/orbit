// Extracted from the tag route (card #137): the tag's TIME CAPSULE feed
// — its filters (debounced search + time window), the infinite-scroll
// pagination, and the live refresh. This hook owns the feed's signals;
// the route stays a wiring file (L5 rule 6). Pure code motion: the
// states, effects, and the realtime channel are exactly what they were
// when the feed lived in the route.
import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from 'solid-js';

import { browserClient, realtimeAuthToken } from '../../lib/supabase-client';
import { getTagEvents, pageSlices, type TagEventRow } from '../../lib/tags';
import { errorMessage } from '../../lib/error-message';
import type { TagEntity } from '../../lib/entity-store';

const PAGE = 30;

export function createTagFeed(options: {
  tagId: Accessor<string>;
  workspaceId: Accessor<string>;
  tag: Accessor<TagEntity | null>;
  offline: Accessor<boolean>;
  /** The rt v2 D6 feed-changed ping (card #291): each ping drives the
   *  same debounced window re-read below. The ping carries no entity id
   *  (the transport injects a message uuid; RT05) — it means only
   *  "re-read the feed query". */
  feedPing: Accessor<number>;
  /** The rt_v2_workspace flag: on, the ping is the feed's live source and
   *  its own postgres_changes channel stays uncreated. An accessor, read
   *  only inside a computation: the flag is an async read, pending on a
   *  fresh mount, and a pending read at setup re-runs the route forever
   *  (card #317). */
  pingActive: Accessor<boolean>;
}) {
  // ── filters: search through the entries + a time window ─────────────
  // The input is debounced: the feed resets on the settled value, not on
  // every keystroke — typing 'design' is one fetch, not six.
  const [queryInput, setQueryInput] = createSignal('');
  const [query, setQuery] = createSignal('');
  let queryTimer: ReturnType<typeof setTimeout> | undefined;
  const onQueryInput = (value: string) => {
    setQueryInput(value);
    clearTimeout(queryTimer);
    queryTimer = setTimeout(() => setQuery(value), 300);
  };
  onCleanup(() => clearTimeout(queryTimer));
  const [windowDays, setWindowDays] = createSignal<number | null>(null);
  const windowFrom = () => {
    const days = windowDays();
    return days === null ? undefined : new Date(Date.now() - days * 86400_000).toISOString();
  };

  // ── the event feed: infinite scroll over the RPC's pages ────────────
  // #255 — the feed is a live server read: offline it stops loading
  // (no error text — the calm note says why) and resumes on reconnect.
  const offline = options.offline;
  const [events, setEvents] = createSignal<TagEventRow[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [done, setDone] = createSignal(false);
  const [feedError, setFeedError] = createSignal<string | null>(null);
  const loadMore = async () => {
    if (offline()) return;
    if (busy() || done() || !options.tag()) return;
    const gen = feedGen;
    setBusy(true);
    try {
      const from = windowFrom();
      const page = await getTagEvents(options.tagId(), {
        offset: events().length,
        limit: PAGE,
        query: query(),
        ...(from ? { from } : {}),
      });
      if (gen !== feedGen) return; // a filter/tag change happened mid-flight
      setEvents([...events(), ...page]);
      if (page.length < PAGE) setDone(true);
    } catch (err) {
      if (gen === feedGen) {
        setFeedError(errorMessage(err));
        setDone(true);
      }
    } finally {
      setBusy(false);
      // A change raced this page: its own first page still needs loading
      // (the reset's call returned early on busy).
      if (gen !== feedGen) void loadMore();
    }
  };
  // A stale in-flight page must never append rows for the previous
  // filter/tag: each reset bumps the generation, late results discard
  // themselves.
  let feedGen = 0;
  const resetFeed = () => {
    feedGen++;
    setEvents([]);
    setDone(false);
    setFeedError(null);
    // Solid 2.0's reads lag writes: loadMore must see the reset's
    // setDone(false) — the microtask boundary lets the flush land first.
    // oxlint-disable-next-line solid/reactivity -- deferred on purpose: the write flush must land before loadMore reads the reset state
    queueMicrotask(() => void loadMore());
  };
  createEffect(
    () => [options.tagId(), options.tag()?.id] as const,
    ([tagId, id]) => {
      if (tagId && id) resetFeed();
    },
  );
  // Filter changes reset the feed (tag identity didn't change).
  createEffect(
    () => [query(), windowDays()] as const,
    () => {
      if (options.tag()) resetFeed();
    },
  );
  // The sentinel: attach on every mount — the observer outlives re-mounts.
  let observer: IntersectionObserver | undefined;
  const ensureObserver = () => {
    if (!observer) {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      });
    }
    return observer;
  };
  onCleanup(() => observer?.disconnect());
  const attachSentinel = (el: HTMLDivElement) => {
    if (el) ensureObserver().observe(el);
  };

  // ── live: new events arrive without a reload ─────────────────────────
  // The feed is a union over several surfaces, so there is no single
  // table to filter by tag — the page watches board_messages,
  // card_comments, and card_tags (add/remove) broadly (RLS limits
  // events to boards this viewer can see) and re-runs the loaded
  // window, debounced. Renames arrive through the workspace engine's
  // tags stream.
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const refreshWindow = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      const gen = feedGen;
      if (busy()) {
        refreshWindow();
        return;
      }
      setBusy(true);
      const tagId = options.tagId();
      // New events land at the TOP (newest first): refreshing the loaded
      // depth plus one page keeps the tail row from dropping off. The
      // RPC caps a single call at 100, so the window walks consecutive
      // slices — an infinite-scrolled feed keeps its depth.
      const target = events().length + PAGE;
      try {
        const rows: TagEventRow[] = [];
        const from = windowFrom();
        for (const { offset, limit } of pageSlices(target)) {
          const slice = await getTagEvents(tagId, {
            offset,
            limit,
            query: query(),
            ...(from ? { from } : {}),
          });
          rows.push(...slice);
          if (slice.length < limit) break; // the feed ran out
        }
        // A filter/tag change raced this fetch: the reset's own load wins.
        if (gen !== feedGen || tagId !== options.tagId()) return;
        setEvents(rows);
        if (rows.length < target) setDone(true);
      } catch {
        // Best-effort live refresh — the next event (or a reload) retries.
      } finally {
        setBusy(false);
      }
    }, 500);
  };
  onCleanup(() => clearTimeout(refreshTimer));
  // D6 (card #291): the ping only advances while the v2 transport runs,
  // so its effect needs no flag gate; the channel below exists only with
  // the flag off — one path only (ADR-0030). The memo keeps an unchanged
  // flag from tearing the channel down and back up.
  let seenPing = 0;
  createEffect(
    () => options.feedPing(),
    (value) => {
      if (value > seenPing) {
        seenPing = value;
        refreshWindow();
      }
    },
  );
  const pingActive = createMemo(() => options.pingActive());
  createEffect(pingActive, (active) => {
    if (active) return;
    const client = browserClient();
    if (!client) return;
    // card_tags covers add/remove events; cards UPDATEs (drags) are
    // deliberately not watched — a colleague rearranging a board would
    // keep resetting the debounce.
    //
    // Every binding is scoped (card #126): the tag's own join rows by
    // tag_id (exact — this tag only, and the PK carries tag_id so
    // DELETEs evaluate), the chat and comment tables by the workspace
    // 0095 denormalized onto them (a mention of THIS tag can only be
    // written in THIS workspace's boards; board_messages runs FULL so
    // a deleted message leaves the feed live, card_comments is
    // soft-delete so UPDATEs always carry the scope). Like the channel
    // name's workspaceId, the tag_id filter is fixed at subscribe —
    // no UI path navigates tag→tag in place (the hub remounts this
    // route), so a param change re-subscribes with it.
    let channel: ReturnType<typeof client.channel> | null = null;
    let disposed = false;
    void realtimeAuthToken(client).then((token) => {
      if (!token || disposed) return;
      channel = client
        .channel(`tag-events:${options.workspaceId()}`, { config: { private: true } })
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'board_messages',
            filter: `workspace_id=eq.${options.workspaceId()}`,
          },
          refreshWindow,
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'card_comments',
            filter: `workspace_id=eq.${options.workspaceId()}`,
          },
          refreshWindow,
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'card_tags',
            filter: `tag_id=eq.${options.tagId()}`,
          },
          refreshWindow,
        )
        .subscribe();
    });
    return () => {
      disposed = true;
      if (channel) void client.removeChannel(channel);
    };
  });

  return {
    queryInput,
    onQueryInput,
    query,
    windowDays,
    setWindowDays,
    events,
    busy,
    done,
    feedError,
    attachSentinel,
  };
}
