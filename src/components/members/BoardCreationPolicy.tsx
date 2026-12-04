// Extracted from the members route (card #137): the owners' board
// creation policy — the GitHub org-style setting for who may create
// boards. A panel is its own module so the route stays a wiring file
// (L5 rule 6).
import { For, Show } from 'solid-js';

import { updateBoardCreation, type WorkspaceRole } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';

export function BoardCreationPolicy(props: {
  workspaceId: string;
  boardCreation: 'admins' | 'team_admins' | 'everyone';
  myRole: WorkspaceRole | null;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  /** Mirror the saved policy on the workspace relay. */
  onRelayTeamOp: (payload: WorkspaceOpPayload) => void;
}) {
  /** Owners set who can create boards (the GitHub org setting). */
  const changeBoardCreation = async (policy: 'admins' | 'team_admins' | 'everyone') => {
    props.onError(null);
    try {
      await updateBoardCreation(props.workspaceId, policy);
      // Relay-after-ack: peers (and the dashboard's create button) flip
      // instantly; the author applies the same op locally since their own
      // broadcast doesn't loop back.
      props.onRelayTeamOp({ kind: 'ws-policy-changed', boardCreation: policy });
      props.onNotice(
        policy === 'admins'
          ? 'Only owners and admins can create boards'
          : policy === 'team_admins'
            ? 'Team admins can create boards ✓'
            : 'Everyone can create boards ✓',
      );
    } catch (cause) {
      props.onError(errorMessage(cause, 'Could not save the setting'));
    }
  };

  return (
    <Show when={props.myRole === 'owner'}>
      <section class="mt-8 rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
          Board creation
        </h2>
        <p class="mb-3 mt-1 text-xs text-neutral-400">
          Who can create boards in this workspace. Owners and admins always can.
        </p>
        <div class="flex gap-2">
          <For each={['admins', 'team_admins', 'everyone'] as const}>
            {(policy) => (
              <button
                type="button"
                class={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  props.boardCreation === policy
                    ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300'
                    : 'border-neutral-200 text-neutral-500 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-400'
                }`}
                onClick={() => void changeBoardCreation(policy)}
              >
                {policy === 'admins'
                  ? 'Owners & admins only'
                  : policy === 'team_admins'
                    ? '+ Team admins'
                    : 'Everyone'}
              </button>
            )}
          </For>
        </div>
      </section>
    </Show>
  );
}
