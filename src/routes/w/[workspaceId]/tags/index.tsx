// The tags hub — one page per workspace: the vocabulary at a glance.
// Listing, counting, and creating (any member — the composer's # menu
// does the same); every kind of EDITING lives on the per-tag page.
import { Title } from '@solidjs/meta';
import { type RouteProps, liveQuery } from '@solidjs/router';
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';

import { createEngine } from '../../../../lib/sync';
import {
  applyDetailOp,
  echoDetailOp,
  guardsForDetailOp,
  mergeWorkspaceDetail,
  tempIdsForDetailOp,
  WS_OPS_KNOWN,
  type WorkspaceOpPayload,
} from '../../../../lib/workspace-ops';
import { findOrCreateTag } from '../../../../lib/boards';
import { getTagCardCounts } from '../../../../lib/tags';
import { flagValue, useFlags } from '../../../../lib/flags/snapshot';
import { createWorkspaceRt } from '../../../../lib/workspaces/rt-detail';
import {
  getWorkspaceSnapshot,
  workspaceStream,
  EMPTY_DETAIL,
  type WorkspaceDetail,
} from '../../../../lib/workspaces';
import { errorMessage } from '../../../../lib/error-message';
import { cachedStream, cachePut } from '../../../../lib/cache';
import { useEntities } from '../../../../lib/entity-store';
import { getMe } from '../../../../lib/auth';
import { createWorkspaceRelay } from '../../../../lib/workspace-relay';
import { brand } from '../../../../lib/brand';
import { useOffline } from '../../../../lib/use-offline';
import { OfflineNote } from '../../../../components/OfflineNote';
import { PanelBoundary } from '../../../../components/PanelBoundary';

export default function TagsPage(props: RouteProps<'/w/:workspaceId/tags'>) {
  const workspaceLive = liveQuery(workspaceStream, 'workspace');
  // The rt v2 workspace source (card #291): flag ON the topic folds into
  // the same detail folds and workspaceStream is never invoked; flag OFF
  // the v1 stream below runs untouched (A7).
  const flags = useFlags();
  const rtV2 = () => flagValue(flags(), 'rt_v2_workspace');
  const me = createMemo(() => getMe());
  const rt = createWorkspaceRt({
    workspaceId: () => props.params.workspaceId,
    enabled: rtV2,
    meId: () => me()?.id ?? null,
  });
  onCleanup(() => rt.dispose());
  // Declared before the engine: its ingest closure references the store.
  const entities = useEntities();
  const engine = createEngine<WorkspaceDetail>({
    streamSource: (key) =>
      rtV2()
        ? rt.streamSource(key)
        : cachedStream(
            `ws-detail:${key}`,
            () => workspaceLive(key),
            'ws-detail-revalidate',
            'ws-detail-open',
          ),
    key: () => props.params.workspaceId,
    empty: EMPTY_DETAIL,
    clone: (snapshot) => ({
      workspace: { ...snapshot.workspace },
      myRole: snapshot.myRole,
      members: snapshot.members.slice(),
      invites: snapshot.invites.slice(),
      boards: snapshot.boards.slice(),
      retiredBoards: snapshot.retiredBoards.slice(),
      access: { ...snapshot.access },
      tags: snapshot.tags.slice(),
      teams: snapshot.teams.map((team) => ({ ...team, members: team.members.slice() })),
      deactivatedTeams: snapshot.deactivatedTeams.slice(),
      teamAccess: Object.fromEntries(
        Object.entries(snapshot.teamAccess).map(([key, value]) => [key, value.slice()]),
      ),
    }),
    merge: mergeWorkspaceDetail,
    // The vocabulary lands in the entity store with every snapshot —
    // the list below reads it through the tagsOfWorkspace selector.
    // Guarded ids keep their local rows (#243 — a relayed rename a
    // snapshot's read predates must not revert the store).
    ingest: (detail, keep) => entities.ingestWorkspaceDetail(detail, keep),
    status: () => (rtV2() ? rt.status() : workspaceLive.status(props.params.workspaceId)),
    refresh: async () => {
      const snapshot = await getWorkspaceSnapshot(props.params.workspaceId);
      if (snapshot) {
        cachePut(`ws-detail:${props.params.workspaceId}`, snapshot);
        rt.adopt(snapshot);
      }
      return snapshot ?? EMPTY_DETAIL;
    },
  });
  const detail = createMemo(() => {
    const view = engine.view();
    return view.workspace.id ? view : null;
  });

  // The vocabulary reads through the entity store (phase 1, ADR-1): the
  // detail gate below keeps the Loading state honest, and every row —
  // name, description — resolves from the one store reference.
  const tags = createMemo(() => entities.tagsOfWorkspace(props.params.workspaceId));

  // ── create ────────────────────────────────────────────────────────────
  // #255 — creating a tag is a server call: offline the form says why,
  // disabled; the vocabulary itself renders from the cached detail.
  const offline = useOffline();

  // The relay (#243): a teammate's rename arrives as a targeted
  // `tag-changed` op — the entity store write repaints the rows in this
  // frame, and the detail draft's row holds as a provisional until the
  // durable poll echoes it. The stream itself no longer re-reads for a
  // rename, so there is nothing else to hear it through.
  const relay = createWorkspaceRelay(
    () => props.params.workspaceId,
    () => me(),
    (op) => {
      if (!('payload' in op) || !op.payload || typeof op.payload !== 'object') return;
      const payload = op.payload as WorkspaceOpPayload;
      if (!WS_OPS_KNOWN.has(payload.kind)) return;
      if (payload.kind === 'tag-changed') {
        entities.writeTags(payload.workspaceId, [
          { id: payload.tagId, name: payload.name, description: payload.description },
        ]);
      }
      engine.applyRemote(
        {
          kind: payload.kind,
          guards: guardsForDetailOp(payload, me()?.id ?? null),
          tempIds: tempIdsForDetailOp(payload),
          apply: (draft) =>
            applyDetailOp(draft, payload, me()?.id ?? null, new Date().toISOString()),
          echo: (durable) => echoDetailOp(durable, payload, me()?.id ?? null),
        },
        op.opId,
      );
    },
  );

  // Card counts per tag — visible cards only (RLS on card_tags). null
  // until the server answers: offline they are unknown, and "0 cards"
  // would be untrue. The verdict rides the compute, so they load on
  // their own when the connection returns.
  const [counts, setCounts] = createSignal<Record<string, number> | null>(null);
  // The ids as ONE sorted string (#243): a rename re-creates the tags
  // array (the store's rows are immutable) and re-sorts it (the list is
  // name-sorted), but the id SET is unchanged — sorted, the memo holds,
  // and the counts query does not re-fire for a one-row change (J6's
  // zero-fetch bar). A created tag adds an id and re-fires, as it should.
  const tagIds = createMemo(() =>
    tags()
      .map((tag) => tag.id)
      .sort()
      .join(','),
  );
  createEffect(
    () => [tagIds(), offline()] as const,
    ([ids]) => {
      if (!ids) return;
      getTagCardCounts(ids.split(',').filter(Boolean))
        .then(setCounts)
        .catch(() => {});
    },
  );
  const [newName, setNewName] = createSignal('');
  const [creating, setCreating] = createSignal(false);
  const [createError, setCreateError] = createSignal<string | null>(null);
  const create = async () => {
    if (creating() || !newName().trim()) return;
    setCreating(true);
    setCreateError(null);
    try {
      await findOrCreateTag(props.params.workspaceId, newName());
      setNewName('');
      await engine.refresh();
    } catch (err) {
      setCreateError(errorMessage(err));
    }
    setCreating(false);
  };

  return (
    <main class="mx-auto max-w-3xl px-4 py-10">
      <Title>Tags - {brand.name}</Title>
      <Show when={detail()} fallback={<p class="mt-8 text-sm text-neutral-400">Loading…</p>}>
        {(data) => (
          <>
            <div class="flex items-center justify-between">
              <div>
                <h1 class="text-2xl font-semibold tracking-tight">Tags</h1>
                <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                  {data().workspace.name} · the workspace's shared vocabulary
                </p>
              </div>
              <a
                href={`/w/${props.params.workspaceId}/members`}
                class="text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                Members →
              </a>
            </div>

            {/* Create: any member (the composer's # menu does the same). */}
            {/* Per-panel error boundaries (card #118): a failure in the
                creator or the vocabulary collapses only its own panel. */}
            <PanelBoundary name="tag-create" route="tags">
              <form
                class="mt-6 flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void create();
                }}
              >
                <input
                  class="w-44 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm shadow-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100 disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-indigo-700 dark:focus:ring-indigo-900"
                  placeholder="New tag name…"
                  value={newName()}
                  maxlength={24}
                  disabled={offline()}
                  onInput={(event) => setNewName(event.currentTarget.value)}
                />
                <button
                  type="submit"
                  disabled={creating() || !newName().trim() || offline()}
                  class="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  Create tag
                </button>
                <OfflineNote />
              </form>
              <Show when={createError()}>
                <p class="mt-1 text-xs text-rose-600 dark:text-rose-400">{createError()}</p>
              </Show>
            </PanelBoundary>

            {/* The vocabulary. */}
            <PanelBoundary name="tag-list" route="tags">
              <Show
                when={tags().length > 0}
                fallback={
                  <p class="mt-8 text-sm text-neutral-400">
                    No tags yet — create one above, or type <span class="font-medium">#</span> in
                    any composer.
                  </p>
                }
              >
                <ul class="mt-4 flex flex-col gap-1.5">
                  <For each={tags()}>
                    {(tag) => (
                      <li>
                        <a
                          href={`/w/${props.params.workspaceId}/tags/${tag.id}`}
                          class="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-neutral-50 dark:hover:bg-neutral-900"
                        >
                          <span class="rounded-md bg-sky-100 px-1.5 py-0.5 text-xs font-semibold text-sky-700 dark:bg-sky-500/20 dark:text-sky-300">
                            #{tag.name}
                          </span>
                          <Show when={counts()}>
                            {(loaded) => (
                              <span class="text-xs text-neutral-400">
                                {loaded()[tag.id] ?? 0} card{loaded()[tag.id] === 1 ? '' : 's'}
                              </span>
                            )}
                          </Show>
                          <Show when={tag.description}>
                            <span class="truncate text-xs text-neutral-400">{tag.description}</span>
                          </Show>
                        </a>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </PanelBoundary>
          </>
        )}
      </Show>
    </main>
  );
}
