// Who may create boards (the GitHub org setting): owners choose, everyone
// else reads the current answer. Saved on click.
import { For, Show, createSignal } from 'solid-js';

import { updateBoardCreation } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';
import { SettingsSection } from './SettingsSection';

const POLICIES = [
  { value: 'admins', label: 'Owners and admins' },
  { value: 'team_admins', label: 'Owners, admins and team admins' },
  { value: 'everyone', label: 'Everyone' },
] as const;

type Policy = (typeof POLICIES)[number]['value'];

export function BoardCreationPolicy(props: {
  workspaceId: string;
  boardCreation: Policy;
  isOwner: boolean;
  /** Mirror the saved policy on the workspace relay. */
  onRelayTeamOp: (payload: WorkspaceOpPayload) => void;
}) {
  const offline = useOffline();
  // The radio being saved; dropped afterwards, so a refused save snaps back.
  const [pending, setPending] = createSignal<Policy | null>(null);
  const change = async (policy: Policy) => {
    setPending(policy);
    try {
      await updateBoardCreation(props.workspaceId, policy);
      // Relay-after-ack: peers (and the dashboard's create button) flip
      // instantly; the author applies the same op locally.
      props.onRelayTeamOp({ kind: 'ws-policy-changed', boardCreation: policy });
      showToast({ message: 'Saved' });
    } catch (cause) {
      showToast({ message: errorMessage(cause, 'Could not save the setting'), tone: 'danger' });
    }
    setPending(null);
  };

  return (
    <SettingsSection
      title="Who can create boards"
      hint={props.isOwner ? undefined : 'Only owners can change this.'}
    >
      <Show
        when={props.isOwner}
        fallback={
          <p class="text-orb-md">
            {POLICIES.find((policy) => policy.value === props.boardCreation)?.label}
          </p>
        }
      >
        <div class="flex flex-col gap-orb-2" role="radiogroup" aria-label="Who can create boards">
          <For each={POLICIES}>
            {(policy) => (
              <label class="flex min-h-6 items-center gap-orb-2 text-orb-md">
                <input
                  type="radio"
                  class="accent-(--orb-accent-strong)"
                  data-orb=""
                  name="board-creation"
                  checked={(pending() ?? props.boardCreation) === policy.value}
                  disabled={offline()}
                  onChange={() => void change(policy.value)}
                />
                {policy.label}
              </label>
            )}
          </For>
        </div>
      </Show>
    </SettingsSection>
  );
}
