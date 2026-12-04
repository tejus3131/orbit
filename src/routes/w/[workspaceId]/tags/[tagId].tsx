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
import { Title } from '@solidjs/meta';
import { type RouteProps, liveQuery } from '@solidjs/router';
import { Show, createMemo } from 'solid-js';

import { TagDescription } from '../../../../components/tags/TagDescription';
import { TagEventFeed } from '../../../../components/tags/TagEventFeed';
import { TagHeader } from '../../../../components/tags/TagHeader';
import { createTagEdit } from '../../../../components/tags/tag-edit';
import { createTagFeed } from '../../../../components/tags/tag-feed';
import { cachePut, cachedStream } from '../../../../lib/cache';
import { useEntities } from '../../../../lib/entity-store';
import { useOffline } from '../../../../lib/use-offline';
import { createEngine } from '../../../../lib/sync';
import { mergeWorkspaceDetail } from '../../../../lib/workspace-ops';
import {
  getWorkspaceSnapshot,
  workspaceStream,
  type WorkspaceDetail,
} from '../../../../lib/workspaces';
import { brand } from '../../../../lib/brand';

const EMPTY_DETAIL: WorkspaceDetail = {
  workspace: { id: '', name: '', invite_domains: [], board_creation: 'team_admins' },
  myRole: null,
  members: [],
  invites: [],
  boards: [],
  access: {},
  tags: [],
  teams: [],
  deactivatedTeams: [],
  teamAccess: {},
};

export default function TagPage(props: RouteProps<'/w/:workspaceId/tags/:tagId'>) {
  const workspaceLive = liveQuery(workspaceStream, 'workspace');
  // Declared before the engine: its ingest closure references the store.
  const entities = useEntities();
  const engine = createEngine<WorkspaceDetail>({
    streamSource: (key) =>
      cachedStream(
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
    ingest: (detail) => entities.ingestWorkspaceDetail(detail),
    status: () => workspaceLive.status(props.params.workspaceId),
    refresh: async () => {
      const snapshot = await getWorkspaceSnapshot(props.params.workspaceId);
      if (snapshot) cachePut(`ws-detail:${props.params.workspaceId}`, snapshot);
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
  const isAdmin = () => detail()?.myRole === 'owner' || detail()?.myRole === 'admin';

  const offline = useOffline();
  // The event capsule: its filter, pagination, and live-refresh signals.
  const feed = createTagFeed({
    tagId: () => props.params.tagId,
    workspaceId: () => props.params.workspaceId,
    tag,
    offline,
  });
  // Editing (owners/admins): name and description.
  const edit = createTagEdit({
    tagId: () => props.params.tagId,
    refresh: () => engine.refresh(),
  });

  return (
    <main class="mx-auto max-w-3xl px-4 py-10">
      <Title>{tag() ? `#${tag()?.name} - ${brand.name}` : `Tag - ${brand.name}`}</Title>
      <Show when={detail()} fallback={<p class="mt-8 text-sm text-neutral-400">Loading…</p>}>
        {(data) => (
          <>
            <TagHeader
              tag={tag()}
              workspaceName={data().workspace.name}
              workspaceId={props.params.workspaceId}
              isAdmin={isAdmin()}
              offline={offline()}
              renaming={edit.renaming()}
              renameDraft={edit.renameDraft()}
              setRenameDraft={edit.setRenameDraft}
              setRenaming={edit.setRenaming}
              rename={edit.rename}
              renameError={edit.renameError()}
            />
            <TagDescription
              tag={tag()}
              isAdmin={isAdmin()}
              offline={offline()}
              editing={edit.editingDescription()}
              draft={edit.descriptionDraft()}
              setEditing={edit.setEditingDescription}
              setDraft={edit.setDescriptionDraft}
              save={edit.saveDescription}
              error={edit.descriptionError()}
            />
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
          </>
        )}
      </Show>
    </main>
  );
}
