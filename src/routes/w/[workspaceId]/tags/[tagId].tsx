// One tag's page — the tag's TIME CAPSULE. Everything that happened to
// the tag, newest first, as one infinite-scroll event feed: cited in
// board chat, in a card comment, in a card description; added to a
// card; removed from a card. A search box and a time window filter the
// entries. The tagged-cards list lives on the search page (?tag=) —
// this page links out instead of duplicating it.
//
// Split into ./../../components/tags/ (card #137): a panel is its own
// module so the route stays a wiring file (L5 rule 6). This entry keeps
// the workspace engine and its snapshot shape so ownership, creation
// order, and reactivity stay exactly what they were when the page was
// one file — the pieces beside it are hooks (filters + feed, editing)
// and render-only panels it composes.
import { Page } from '../../../../components/frame/Page';
import { Title } from '@solidjs/meta';
import { useNavigate, type RouteProps } from '@solidjs/router';
import { Show, createMemo, createSignal, lazy, onCleanup } from 'solid-js';

import { LazyPanel, PanelWaiting } from '../../../../components/LazyPanel';
import { TagHeader } from '../../../../components/tags/TagHeader';
import { createTagEdit } from '../../../../components/tags/tag-edit';
import { createTagFeed } from '../../../../components/tags/tag-feed';
import { cachePut, cachedStream } from '../../../../lib/cache';
import { useEntities } from '../../../../lib/entity-store';
import type { WorkspaceRt } from '../../../../lib/workspaces/rt-detail';
import { useOffline } from '../../../../lib/use-offline';
import { EntityLoading } from '../../../../components/members/EntityHeader';
import { tagsPath } from '../../../../lib/nav/addresses';
import { namePage } from '../../../../lib/nav/page-name';
import { getMe } from '../../../../lib/auth';
import { createEngine } from '../../../../lib/sync';
import { createWorkspaceRelay } from '../../../../lib/workspace-relay';
import {
  applyDetailOp,
  echoDetailOp,
  guardsForDetailOp,
  mergeWorkspaceDetail,
  tempIdsForDetailOp,
  WS_OPS_KNOWN,
  type WorkspaceOpPayload,
} from '../../../../lib/workspace-ops';
import {
  getWorkspaceSnapshot,
  EMPTY_DETAIL,
  type WorkspaceDetail,
} from '../../../../lib/workspaces';
import { brand } from '../../../../lib/brand';

// Its own file: the header stands before the history is even asked for.
const TagEventFeed = lazy(() => import('../../../../components/tags/TagEventFeed'));

export default function TagPage(props: RouteProps<'/w/:workspaceId/tags/:tagId'>) {
  // The rt v2 workspace source (card #291, the only path since #296): the
  // topic folds into the detail folds, and the D6 feed-changed notice
  // pings the feed's debounced re-read (the feed has no channel of its
  // own).
  const [feedPing, setFeedPing] = createSignal(0);
  const me = createMemo(() => getMe());
  // The v2 module is DYNAMICALLY imported — the same seam the board
  // page's workspace half takes (the /b/:boardId budget's rule; the tag
  // page's budget is tighter still): the transport module's weight
  // never rides the route chunk.
  let rtP: Promise<WorkspaceRt> | null = null;
  const rtFor = () =>
    (rtP ??= import('../../../../lib/workspaces/rt-detail').then((m) =>
      m.createWorkspaceRt({
        workspaceId: () => props.params.workspaceId,
        meId: () => me()?.id ?? null,
        onFeedChanged: () => setFeedPing((n) => n + 1),
      }),
    ));
  onCleanup(() => {
    if (rtP) void rtP.then((r) => r.dispose());
  });
  // Declared before the engine: its ingest closure references the store.
  const entities = useEntities();
  const engine = createEngine<WorkspaceDetail>({
    streamSource: (key) =>
      cachedStream(
        `ws-detail:${key}`,
        () => rtFor().then((r) => r.streamSource(key)),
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
    // The vocabulary lands in the entity store with every snapshot.
    // Guarded ids keep their local rows (#243 — a relayed rename a
    // snapshot's read predates must not revert the store).
    ingest: (detail, keep) => entities.ingestWorkspaceDetail(detail, keep),
    // rt.status's word, inline (the module is lazy): the hard offline
    // verdict through useOffline — already on this page — is the same
    // truth rt-detail's status reads (offline → closed, else connected).
    status: () => (offline() ? 'closed' : 'connected'),
    refresh: async () => {
      const snapshot = await getWorkspaceSnapshot(props.params.workspaceId);
      if (snapshot) {
        cachePut(`ws-detail:${props.params.workspaceId}`, snapshot);
        // Adopt into the fork only once the v2 source has run (rtP set).
        if (rtP) void rtP.then((r) => r.adopt(snapshot));
      }
      return snapshot ?? EMPTY_DETAIL;
    },
  });
  const detail = createMemo(() => {
    const view = engine.view();
    return view.workspace.id ? view : null;
  });
  // The tag row resolves from the entity store (phase 1, ADR-1): a rename
  // on ANY surface — here, the board, another tab — lands as one store
  // write and this page's heading, chips, and links move in that frame.
  const tag = createMemo(() => entities.tagById(props.params.tagId) ?? null);
  namePage(
    () => props.params.tagId,
    () => (tag() ? `#${tag()?.name}` : null),
  );
  const isAdmin = () => detail()?.myRole === 'owner' || detail()?.myRole === 'admin';

  // ── the relay: the author announces saved renames; receivers write ─────
  // The entity store (the L2 typed row event) and hold the detail draft's
  // row as a provisional — the stream itself no longer re-reads for a
  // rename (#243, J6's zero-refetch bar). The author's own broadcast
  // never loops back; their page converges through the refresh below.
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
  const announceTag = (row: { tagId: string; name: string; description: string }) => {
    relay.broadcastOp({
      opId: crypto.randomUUID(),
      payload: {
        kind: 'tag-changed',
        tagId: row.tagId,
        workspaceId: props.params.workspaceId,
        name: row.name,
        description: row.description,
      },
    });
  };

  const offline = useOffline();
  // The event capsule: its filter, pagination, and live-refresh signals.
  // The D6 feed ping drives the debounced window re-read (the feed has
  // no row-change channel of its own).
  const feed = createTagFeed({
    tagId: () => props.params.tagId,
    tag,
    offline,
    feedPing,
  });
  // Owners/admins: name, description and merge.
  const navigate = useNavigate();
  const edit = createTagEdit({
    tagId: () => props.params.tagId,
    refresh: () => engine.refresh(),
    onSaved: announceTag,
    onMerged: (targetId) => {
      navigate(`${tagsPath(props.params.workspaceId)}/${targetId}`, { replace: true });
      void engine.refresh();
    },
  });

  return (
    <Page width="4xl">
      <Title>{tag() ? `#${tag()?.name} - ${brand.name}` : `Tag - ${brand.name}`}</Title>
      <Show when={detail()} fallback={<EntityLoading label="Loading tag" />}>
        <>
          <TagHeader
            tag={tag()}
            others={entities
              .tagsOfWorkspace(props.params.workspaceId)
              .filter((other) => other.id !== props.params.tagId)}
            isAdmin={isAdmin()}
            offline={offline()}
            edit={edit}
          />
          <LazyPanel
            name="tag-events"
            route="tag"
            what="the tag’s history"
            waiting={<PanelWaiting />}
          >
            <TagEventFeed
              queryInput={feed.queryInput()}
              onQueryInput={feed.onQueryInput}
              windowDays={feed.windowDays()}
              setWindowDays={feed.setWindowDays}
              query={feed.query()}
              offline={offline()}
              events={feed.events()}
              busy={feed.busy()}
              done={feed.done()}
              feedError={feed.feedError()}
              attachSentinel={feed.attachSentinel}
            />
          </LazyPanel>
        </>
      </Show>
    </Page>
  );
}
