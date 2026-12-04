// Extracted from the members route (card #137): the page header — the
// workspace's name and rename flow (owners), the viewer's role, and the
// leave-workspace path. A panel is its own module so the route stays a
// wiring file (L5 rule 6).
import { revalidate, useNavigate } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { leaveWorkspace, renameWorkspace, type WorkspaceRole } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';

export function MembersHeader(props: {
  workspaceId: string;
  workspace: { name: string };
  myRole: WorkspaceRole | null;
  meId: string | null;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  /** Enqueue a member op through the page's engine + relay (leave). */
  onRunOp: (payload: WorkspaceOpPayload, send: () => Promise<unknown>) => void;
}) {
  const navigate = useNavigate();
  // Workspace rename (owners). Leaving is a server op with a redirect
  // after it — offline both say why, disabled.
  const offline = useOffline();
  const [renaming, setRenaming] = createSignal(false);
  const [nameDraft, setNameDraft] = createSignal('');
  const [confirmingLeave, setConfirmingLeave] = createSignal(false);
  const [leaving, setLeaving] = createSignal(false);

  const leave = () => {
    props.onError(null);
    setLeaving(true);
    props.onRunOp({ kind: 'member-removed', userId: props.meId ?? '' }, async () => {
      await leaveWorkspace(props.workspaceId);
      setConfirmingLeave(false);
      setLeaving(false);
      // The dashboard must know the cookie's workspace is gone — it
      // shows the workspace picker instead of a dead board list.
      revalidate('workspaces');
      revalidate('boards');
      navigate('/');
    });
  };

  // ── workspace management (owners) ────────────────────────────────────
  const rename = async () => {
    const name = nameDraft().trim();
    if (!name || name === props.workspace.name) {
      setRenaming(false);
      return;
    }
    props.onError(null);
    try {
      await renameWorkspace(props.workspaceId, name);
      setRenaming(false);
      props.onNotice('Workspace renamed ✓');
    } catch (cause) {
      props.onError(errorMessage(cause, 'Could not rename'));
    }
  };

  return (
    <div class="flex items-center justify-between">
      <div>
        <Show
          when={!renaming()}
          fallback={
            <form
              class="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void rename();
              }}
            >
              <input
                class="text-2xl font-semibold tracking-tight"
                value={nameDraft()}
                onInput={(event) => setNameDraft(event.currentTarget.value)}
                autofocus
              />
              <button
                type="submit"
                disabled={offline()}
                class="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                Save
              </button>
              <button
                type="button"
                class="text-xs font-medium text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300"
                onClick={() => setRenaming(false)}
              >
                Cancel
              </button>
            </form>
          }
        >
          <h1 class="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            {props.workspace.name}
            <Show when={props.myRole === 'owner'}>
              <button
                type="button"
                title="Rename workspace"
                disabled={offline()}
                class="rounded-md px-1.5 py-0.5 text-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                onClick={() => {
                  setNameDraft(props.workspace.name);
                  setRenaming(true);
                }}
              >
                ✎
              </button>
            </Show>
          </h1>
        </Show>
        <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
          People with access · you are {props.myRole} <OfflineNote />
        </p>
      </div>
      <div class="flex items-center gap-2">
        <Show when={props.myRole !== 'owner'}>
          <Show
            when={confirmingLeave()}
            fallback={
              <button
                type="button"
                disabled={offline()}
                class="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                onClick={() => setConfirmingLeave(true)}
              >
                Leave workspace
              </button>
            }
          >
            <span class="flex items-center gap-1 text-sm text-red-600 dark:text-red-400">
              Really leave?
              <button
                type="button"
                disabled={leaving() || offline()}
                class="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-60"
                onClick={() => void leave()}
              >
                {leaving() ? 'Leaving…' : 'Yes, leave'}
              </button>
              <button
                type="button"
                class="rounded-lg px-2 py-1 text-xs font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                onClick={() => setConfirmingLeave(false)}
              >
                Cancel
              </button>
            </span>
          </Show>
        </Show>
        <a
          href="/"
          class="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          ← Boards
        </a>
      </div>
    </div>
  );
}
