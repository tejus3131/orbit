// The tags hub — one page per workspace: the vocabulary at a glance.
// Listing, counting, and creating (any member — the composer's # menu
// does the same); every kind of EDITING lives on the per-tag page.
import { Page } from '../../../../components/frame/Page';
import { Title } from '@solidjs/meta';
import { type RouteProps } from '@solidjs/router';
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
import { createWorkspaceRt } from '../../../../lib/workspaces/rt-detail';
import {
  getWorkspaceSnapshot,
  EMPTY_DETAIL,
  type WorkspaceDetail,
} from '../../../../lib/workspaces';
import { errorMessage } from '../../../../lib/error-message';
import { cachePut } from '../../../../lib/cache';
import { useEntities } from '../../../../lib/entity-store';
import { getMe } from '../../../../lib/auth';
import { createWorkspaceRelay } from '../../../../lib/workspace-relay';
import { brand } from '../../../../lib/brand';
import { useOffline } from '../../../../lib/use-offline';
import { OfflineNote } from '../../../../components/OfflineNote';
import { Button } from '../../../../components/ui/Button';
import { Skeleton } from '../../../../components/ui/Feedback';
import { Input } from '../../../../components/ui/Input';
import { EmptyState } from '../../../../components/ui/States';
import { Surface } from '../../../../components/ui/Surface';
import { FOCUS } from '../../../../components/ui/styles';
import { PanelBoundary } from '../../../../components/PanelBoundary';

export default function TagsPage(props: RouteProps<'/w/:workspaceId/tags'>) {
  // The rt v2 workspace source (card #291, the only path since #296): the
  // workspace topic folds into the detail folds, no workspaceStream.
  const me = createMemo(() => getMe());
  const rt = createWorkspaceRt({
    workspaceId: () => props.params.workspaceId,
    meId: () => me()?.id ?? null,
  });
  onCleanup(() => rt.dispose());
  // Declared before the engine: its ingest closure references the store.
  const entities = useEntities();
  const engine = createEngine<WorkspaceDetail>({
    streamSource: (key) => rt.streamSource(key),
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
    status: () => rt.status(),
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
    <Page width="3xl">
      <Title>Tags - {brand.name}</Title>
      <Show
        when={detail()}
        fallback={
          <div class="flex flex-col gap-orb-3" role="status" aria-label="Loading tags">
            <Skeleton class="h-8 w-32" />
            <Skeleton class="h-14 w-full" />
          </div>
        }
      >
        {(data) => (
          <>
            <h1 class="text-orb-xl font-semibold">Tags</h1>
            <p class="mb-orb-4 text-orb-sm text-orb-text-2">
              {data().workspace.name} <OfflineNote />
            </p>

            {/* Create: any member (the composer's # menu does the same). */}
            {/* Per-panel error boundaries (card #118): a failure in the
                creator or the vocabulary collapses only its own panel. */}
            <PanelBoundary name="tag-create" route="tags">
              <form
                class="mb-orb-3 flex gap-orb-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void create();
                }}
              >
                <div class="w-56">
                  <Input
                    aria-label="New tag name"
                    placeholder="New tag name…"
                    value={newName()}
                    maxlength={24}
                    disabled={offline()}
                    onInput={setNewName}
                  />
                </div>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={creating() || !newName().trim() || offline()}
                >
                  Create tag
                </Button>
              </form>
              <Show when={createError()}>
                <p role="alert" class="mb-orb-3 text-orb-sm text-orb-danger">
                  {createError()}
                </p>
              </Show>
            </PanelBoundary>

            {/* The vocabulary. */}
            <PanelBoundary name="tag-list" route="tags">
              <Show
                when={tags().length > 0}
                fallback={
                  <EmptyState
                    icon="tag"
                    title="No tags yet"
                    body="Create one above, or type # in a card, comment or chat."
                  />
                }
              >
                <Surface>
                  <ul class="divide-y divide-orb-line">
                    <For each={tags()}>
                      {(tag) => (
                        <li class="hover:bg-orb-bg-2">
                          <a
                            href={`/w/${props.params.workspaceId}/tags/${tag.id}`}
                            class={['flex items-center gap-orb-3 px-orb-4 py-orb-3', FOCUS]}
                          >
                            <span class="min-w-0 flex-1">
                              <span class="block text-orb-md font-medium">
                                <span
                                  class="inline-block max-w-full truncate align-bottom"
                                  data-tag-id={tag.id}
                                >
                                  #{tag.name}
                                </span>
                              </span>
                              <Show when={tag.description}>
                                <span class="block truncate text-orb-sm text-orb-text-2">
                                  {tag.description}
                                </span>
                              </Show>
                            </span>
                            <Show when={counts()}>
                              {(loaded) => (
                                <span class="shrink-0 text-orb-sm tabular-nums text-orb-text-2">
                                  {loaded()[tag.id] ?? 0} card{loaded()[tag.id] === 1 ? '' : 's'}
                                </span>
                              )}
                            </Show>
                          </a>
                        </li>
                      )}
                    </For>
                  </ul>
                </Surface>
              </Show>
            </PanelBoundary>
          </>
        )}
      </Show>
    </Page>
  );
}
