import { Title } from '@solidjs/meta';
import { useSearchParams } from '@solidjs/router';
import { Show, createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js';

import { Page } from '../components/frame/Page';
import { MembershipWatch } from '../components/MembershipWatch';
import { PanelBoundary } from '../components/PanelBoundary';
import { SearchFilterBar } from '../components/search/SearchFilterBar';
import { SearchResults } from '../components/search/SearchResults';
import { createDetailLive } from '../components/search/create-detail-live';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { EmptyState, ErrorState } from '../components/ui/States';
import { getMe } from '../lib/auth';
import { searchCards, type SearchHit } from '../lib/boards';
import { brand } from '../lib/brand';
import { readSavedCards } from '../lib/commands/saved';
import {
  parseSearch,
  resolveSearch,
  searchSaved,
  setFilter,
  type SearchFilters,
} from '../lib/search-syntax';
import { trackSearch } from '../lib/search-tracking';
import { useOffline } from '../lib/use-offline';
import { getMyWorkspaces, type WorkspaceDetail } from '../lib/workspaces';

const SEARCH_DELAY_MS = 200;
/** The server's cap (searchCards). */
const CAP = 200;

type Answer = { ws: string; key: string; hits: SearchHit[] };

// Back paints the last answer at once, so the scroll has somewhere to land.
let last: Answer | null = null;

/**
 * Every card of the workspace the viewer can see (#175). The query string is
 * the whole state: typed filters, the filter buttons and the address are one.
 * Offline it searches the boards saved on this device.
 */
export default function SearchPage() {
  const workspaces = createMemo(() => getMyWorkspaces());
  const workspaceId = () => workspaces().find((w) => w.current)?.id ?? '';
  const me = createMemo(() => getMe());
  const offline = useOffline();
  // `autofocus` only fires on a full load. Focusing must not undo back's scroll.
  let box: HTMLInputElement | undefined;
  onSettled(() => void box?.focus({ preventScroll: true }));

  // LIVE: access and name changes reshape the filters and re-run the search.
  const [detail, setDetail] = createSignal<WorkspaceDetail | null>(null);
  const [changes, setChanges] = createSignal(0);
  const [retries, setRetries] = createSignal(0);
  // No workspace names and nothing saved: the search cannot start.
  const [unreadable, setUnreadable] = createSignal(false);
  createDetailLive({
    workspaceId,
    setDetail,
    setDirty: () => {
      setUnreadable(false);
      setChanges((n) => n + 1);
    },
    onFail: () => setUnreadable(true),
    attempt: retries,
  });

  const [params, setParams] = useSearchParams<{
    q?: string;
    tag?: string;
    priority?: string;
    resolved?: string;
    board?: string;
  }>();
  const [query, setQuery] = createSignal('');
  // What this page last put in the address, so its own write is not read back.
  let written = '';
  createEffect(
    () => params.q ?? '',
    (q) => {
      if (q === written) return;
      written = q;
      setQuery(q);
    },
  );
  const change = (next: string) => {
    written = next;
    setQuery(next);
    setParams({ q: next || undefined }, { replace: true });
  };

  // Links sent before the query box (?tag=, ?priority=, ?resolved=, ?board=)
  // become words of the query.
  createEffect(
    () => ({
      tag: params.tag,
      priority: params.priority,
      resolved: params.resolved,
      board: params.board,
      boards: detail()?.boards,
    }),
    (old) => {
      if (!old.tag && !old.priority && !old.resolved && !old.board) return;
      // A board is named by the workspace's list: wait for it.
      if (old.board && !old.boards?.length) return;
      let next = params.q ?? '';
      if (old.tag) next = setFilter(next, 'tag', [old.tag]);
      if (old.priority) next = setFilter(next, 'priority', [old.priority]);
      if (old.resolved === 'resolved') next = setFilter(next, 'is', ['finished']);
      if (old.resolved === 'both') next = setFilter(next, 'is', ['any']);
      if (old.board) {
        const name = old.boards?.find((board) => board.id === old.board)?.name;
        next = setFilter(next, 'board', [name ?? old.board]);
      }
      written = next;
      setQuery(next);
      setParams(
        {
          q: next || undefined,
          tag: undefined,
          priority: undefined,
          resolved: undefined,
          board: undefined,
        },
        { replace: true },
      );
    },
  );

  const resolved = createMemo(() => {
    const current = detail();
    // Just after a switch the old workspace's names may still be held.
    if (!current || current.workspace.id !== workspaceId()) return null;
    return resolveSearch(parseSearch(query()), {
      boards: current.boards,
      tags: current.tags,
      members: current.members,
      teams: current.teams,
      meId: me()?.id ?? null,
    });
  });

  const key = createMemo(() => {
    const found = resolved();
    return found ? JSON.stringify([workspaceId(), found.filters, found.unknown]) : null;
  });
  const [answer, setAnswer] = createSignal<Answer | null>(null);
  const [failed, setFailed] = createSignal(false);

  createEffect(
    () => {
      const found = resolved();
      const ws = workspaceId();
      if (!found || !ws) return null;
      return {
        ws,
        off: offline(),
        filters: found.filters,
        none: found.unknown.length > 0,
        boards: detail()!.boards,
        key: key()!,
        again: changes() + retries(),
      };
    },
    (run) => {
      if (!run) return;
      let stale = false;
      const startedAt = Date.now() + SEARCH_DELAY_MS;
      let settled: ReturnType<typeof setTimeout> | undefined;
      const show = (hits: SearchHit[]) => {
        if (stale) return;
        const ms = Date.now() - startedAt - SEARCH_DELAY_MS;
        settled = trackSearch(untrack(query), hits.length, run.off, startedAt);
        last = { ws: run.ws, key: run.key, hits };
        setAnswer(last);
        setFailed(false);
      };
      const timer = setTimeout(() => {
        if (run.none) show([]);
        else if (run.off) void savedHits(run.boards, run.filters).then(show);
        else {
          searchCards(run.ws, run.filters)
            .then(show)
            .catch(() => !stale && setFailed(true));
        }
      }, SEARCH_DELAY_MS);
      return () => {
        stale = true;
        clearTimeout(timer);
        clearTimeout(settled);
      };
    },
  );

  // Rows of another workspace never show; a saved answer shows only for the
  // same words; while you type, this page's previous rows stay, marked busy.
  const shown = () => {
    const held = answer() ?? (last && last.key === key() ? last : null);
    return held && held.ws === workspaceId() ? held : null;
  };
  const current = () => shown()?.key === key();
  const hits = () => shown()?.hits ?? [];
  const count = () =>
    hits().length >= CAP
      ? `First ${CAP} cards. Narrow the search to see the others.`
      : `${hits().length} card${hits().length === 1 ? '' : 's'}`;

  return (
    <Page width="3xl">
      <MembershipWatch />
      <Title>Search - {brand.name}</Title>
      <div class="flex flex-col gap-orb-3">
        <h1 class="text-orb-xl font-semibold text-orb-text">Search cards</h1>
        <Input
          type="search"
          aria-label="Search cards"
          placeholder="Words, #12, board:… tag:… assignee:me is:finished"
          ref={(element: HTMLInputElement) => (box = element)}
          autocomplete="off"
          value={query()}
          onInput={change}
        />
        <SearchFilterBar query={query()} onQuery={change} detail={detail()} />

        <PanelBoundary name="search" route="search">
          <Show
            when={workspaceId()}
            fallback={
              <EmptyState
                icon="magnifying-glass"
                title="Pick a workspace to search"
                body="Search looks through one workspace at a time."
                action={
                  <a href="/" class="underline">
                    Choose a workspace
                  </a>
                }
              />
            }
          >
            <p role="status" class="text-orb-sm text-orb-text-3">
              <Show when={offline()}>Offline: searching the cards saved on this device. </Show>
              <Show
                when={current()}
                fallback={!failed() && !unreadable() && <span class="orb-wait">Searching…</span>}
              >
                {count()}
              </Show>
            </p>
            <Show when={unreadable()}>
              <ErrorState
                title="Search could not start"
                body="This workspace could not be read. Nothing was changed."
                onRetry={() => {
                  setUnreadable(false);
                  setRetries((n) => n + 1);
                }}
              />
            </Show>
            <Show when={failed()}>
              <ErrorState
                title="Search failed"
                body="Nothing was changed. The results below may be old."
                onRetry={() => setRetries((n) => n + 1)}
              />
            </Show>
            <div aria-busy={current() ? undefined : 'true'} class={{ 'opacity-60': !current() }}>
              <SearchResults hits={hits()} workspaceId={workspaceId()} detail={detail()} />
            </div>
            <Show when={current() && hits().length === 0 && !failed()}>
              <EmptyState
                icon="magnifying-glass"
                title={
                  resolved()?.unknown.length
                    ? `Nothing here is called ${resolved()!.unknown.join(', ')}`
                    : 'No cards match'
                }
                body="Try fewer words or filters."
                action={
                  <Show when={query()}>
                    <Button variant="secondary" onClick={() => change('')}>
                      Clear all
                    </Button>
                  </Show>
                }
              />
            </Show>
          </Show>
        </PanelBoundary>
      </div>
    </Page>
  );
}

const savedHits = async (
  boards: readonly { id: string; name: string }[],
  filters: SearchFilters,
): Promise<SearchHit[]> => searchSaved(await readSavedCards(boards), filters).slice(0, CAP);
