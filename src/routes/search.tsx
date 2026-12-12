import { Title } from '@solidjs/meta';
import { Page } from '../components/frame/Page';
import { useSearchParams } from '@solidjs/router';
import { createEffect, createMemo, createSignal } from 'solid-js';

import { SearchFilterBar, type SearchResolved } from '../components/search/SearchFilterBar';
import { SearchResults } from '../components/search/SearchResults';
import { createDetailLive } from '../components/search/create-detail-live';
import { MembershipWatch } from '../components/MembershipWatch';
import { searchCards, type SearchHit } from '../lib/boards';
import { brand } from '../lib/brand';
import { getMyWorkspaces, type WorkspaceDetail } from '../lib/workspaces';
import { useOffline } from '../lib/use-offline';

/**
 * Workspace-wide card search — the GitHub-issues view: any card on any
 * board the viewer can see, filtered by text (title, description, #number),
 * tags, priority, assignee, creator, or board. Clicking a hit deep-links
 * to the card's board with the drawer open. The filter bar and the
 * results list are render-only panels (src/components/search/); the
 * filter state, the deep links and the search itself stay here.
 */
export default function SearchPage() {
  const workspaces = createMemo(() => getMyWorkspaces());
  const workspaceId = () => workspaces().find((w) => w.current)?.id ?? '';
  // #255 — search runs on the server: offline the input disables and
  // says why; a pending search fires on reconnect.
  const offline = useOffline();

  // Members + tags for the filter bar — LIVE: access changes (grants,
  // revokes, invites) reshape the filter options and the results without
  // a refresh (the stream re-yields, the search re-runs). The rt v2
  // branch lives with the subscription (create-detail-live.ts).
  const [detail, setDetail] = createSignal<WorkspaceDetail | null>(null);
  /** A person's cards include the ones assigned to their groups. */
  const withGroups = (ids: string[]) => {
    const accounts = new Set(
      (detail()?.members ?? []).filter((m) => ids.includes(m.person_id)).map((m) => m.user_id),
    );
    const groups = (detail()?.teams ?? []).filter((team) =>
      team.members.some((m) => accounts.has(m.user_id)),
    );
    return [...new Set([...ids, ...groups.map((team) => team.id)])];
  };
  const [dirty, setDirty] = createSignal(true);
  createDetailLive({
    workspaceId,
    setDetail,
    setDirty: () => setDirty(true),
  });

  const [searchParams, setSearchParams] = useSearchParams<{
    tag?: string;
    q?: string;
    priority?: string;
    resolved?: string;
    board?: string;
  }>();
  const [query, setQuery] = createSignal('');
  const [selectedTags, setSelectedTags] = createSignal<string[]>([]);
  const [priorities, setPriorities] = createSignal<string[]>([]);
  const [assignees, setAssignees] = createSignal<string[]>([]);
  const [creators, setCreators] = createSignal<string[]>([]);
  const [untagged, setUntagged] = createSignal(false);
  // The time capsule (0059): the default search view is unresolved cards;
  // the resolved shelf (board settings) deep-links in with resolved ones.
  const [resolved, setResolved] = createSignal<SearchResolved>('unresolved');
  const [boards, setBoards] = createSignal<string[]>([]);
  const [hits, setHits] = createSignal<SearchHit[]>([]);
  const [busy, setBusy] = createSignal(false);

  // Deep link: /search?tag=backend preselects that tag.
  createEffect(
    () => (detail()?.tags.length ?? 0) > 0 && searchParams.tag,
    (tag) => {
      if (!tag) return;
      const match = detail()?.tags.find((t) => t.name === tag);
      if (match && !selectedTags().includes(match.id)) {
        setSelectedTags([match.id]);
        setDirty(true);
      }
    },
  );
  createEffect(
    () => (detail()?.tags.length ?? 0) > 0 && searchParams.q,
    (q) => {
      if (q) setQuery(q);
    },
  );
  // Deep link: /search?priority=high preselects that priority (the
  // activity timeline's priority chips route here).
  createEffect(
    () => searchParams.priority,
    (priority) => {
      if (priority && !priorities().includes(priority)) {
        setPriorities([priority]);
        setDirty(true);
      }
    },
  );
  // Deep link: ?resolved=resolved|both (the board settings resolved
  // shelf routes here).
  createEffect(
    () => searchParams.resolved,
    (value) => {
      if ((value === 'resolved' || value === 'both') && resolved() !== value) {
        setResolved(value);
        setDirty(true);
      }
    },
  );
  // Deep link: ?board=<id> preselects that board.
  createEffect(
    () => (detail()?.boards.length ?? 0) > 0 && searchParams.board,
    (boardId) => {
      if (
        boardId &&
        detail()?.boards.some((b) => b.id === boardId) &&
        !boards().includes(boardId)
      ) {
        setBoards([boardId]);
        setDirty(true);
      }
    },
  );

  // Run the search when filters change. The compute returns the filter
  // bundle itself (a fresh object every change) — Solid 2 skips the apply
  // when the computed value is identical, so a constant `true` would fire
  // exactly once.
  createEffect(
    () => ({
      q: query(),
      tags: selectedTags(),
      priorities: priorities(),
      assignees: assignees(),
      assigneeTeams: withGroups(assignees()),
      creators: creators(),
      untagged: untagged(),
      resolved: resolved(),
      boards: boards(),
      ws: workspaceId(),
      dirty: dirty(),
    }),
    (filters) => {
      // dirty is only consumed once the workspace id is known — otherwise
      // the very first search is swallowed while the query loads and never
      // re-runs.
      if (!filters.dirty || !filters.ws) return;
      // #255 — search runs on the server; offline the input is disabled
      // and a pending (still dirty) search fires on reconnect.
      if (offline()) return;
      setDirty(false);
      setBusy(true);
      // Only set keys cross the wire — undefined values make the server
      // function codec reject the call before it ever leaves the page.
      void searchCards(filters.ws, {
        ...(filters.q.trim() ? { query: filters.q.trim() } : {}),
        resolved: filters.resolved,
        ...(filters.boards.length > 0 ? { boardIds: filters.boards } : {}),
        ...(filters.tags.length > 0 ? { tagIds: filters.tags } : {}),
        ...(filters.priorities.length > 0 ? { priorities: filters.priorities } : {}),
        ...(filters.assignees.length > 0 ? { assigneeIds: filters.assigneeTeams } : {}),
        ...(filters.creators.length > 0 ? { creatorIds: filters.creators } : {}),
        ...(filters.untagged ? { untagged: true } : {}),
      })
        .then(setHits)
        .catch(() => setHits([]))
        .finally(() => setBusy(false));
    },
  );

  const reset = () => {
    setQuery('');
    setSelectedTags([]);
    setPriorities([]);
    setAssignees([]);
    setCreators([]);
    setUntagged(false);
    setSearchParams({ tag: '' }, { replace: true });
    setDirty(true);
  };

  return (
    <Page width="4xl">
      <MembershipWatch />
      <Title>Search - {brand.name}</Title>
      <div class="flex items-center justify-between">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight">Search cards</h1>
          <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Every card across {workspaces().find((w) => w.current)?.name ?? 'your workspace'} —
            text, tags, priority, assignee, or creator.
          </p>
        </div>
        <a href="/home" class="text-sm text-indigo-600 underline dark:text-indigo-400">
          ← Boards
        </a>
      </div>

      {/* ── filter bar ─────────────────────────────────────────────────── */}
      <SearchFilterBar
        offline={offline()}
        query={query}
        onQuery={(value) => {
          setQuery(value);
          setDirty(true);
        }}
        detail={detail}
        selectedTags={selectedTags}
        onTags={(next) => {
          setSelectedTags(next);
          setDirty(true);
        }}
        priorities={priorities}
        onPriorities={(next) => {
          setPriorities(next);
          setDirty(true);
        }}
        resolved={resolved}
        onResolved={(next) => {
          setResolved(next);
          setDirty(true);
        }}
        boards={boards}
        onBoards={(next) => {
          setBoards(next);
          setDirty(true);
        }}
        assignees={assignees}
        onAssignees={(next) => {
          setAssignees(next);
          setDirty(true);
        }}
        creators={creators}
        onCreators={(next) => {
          setCreators(next);
          setDirty(true);
        }}
        untagged={untagged}
        onReset={reset}
      />

      {/* ── results ────────────────────────────────────────────────────── */}
      <SearchResults hits={hits} busy={busy} detail={detail} />
    </Page>
  );
}
