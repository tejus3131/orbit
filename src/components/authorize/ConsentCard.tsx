// Extracted from the MCP authorize route (card #137): the consent card —
// what the agent will be able to do, the connection's name, the
// grant-all shortcut and the permission picker. Render-only: props in,
// events out; the name, grant-all and selection state live in the route
// and its consent hook.
import { Show } from 'solid-js';

import { PermissionPicker } from '../PermissionPicker';
import { Checkbox } from '../ui/Choice';
import { CONTROL } from '../ui/styles';
import { brand } from '../../lib/brand';
import type { WorkspaceChoice } from '../../lib/mcp-auth';
import type { PermissionSelection } from '../../lib/mcp-permissions';

export function ConsentCard(props: {
  callbackHost: string;
  connectionName: string;
  suggestedName: string;
  onNameInput: (value: string) => void;
  grantAll: boolean;
  onGrantAll: (checked: boolean) => void;
  permissions: PermissionSelection;
  workspaces: WorkspaceChoice[];
  onPermissionsChange: (next: PermissionSelection) => void;
}) {
  return (
    <div class="mt-orb-4 space-y-orb-3 rounded-orb-lg border border-orb-line bg-orb-surface p-orb-4 text-orb-md">
      <p class="text-orb-text-2">
        This agent will be able to act <strong class="text-orb-text">as you</strong> in {brand.name}
        : read and edit your boards, cards, comments and chats, manage your teams and notifications,
        within what you allow below. You can revoke it any time under{' '}
        <a href="/home/agents" class="underline">
          You → Agents
        </a>
        .
      </p>
      <p class="text-orb-text-2">
        Callback host: <span class="font-orb-mono break-all">{props.callbackHost}</span>
      </p>
      <label class="block">
        <span class="mb-1 block font-medium">Name this connection</span>
        <input
          type="text"
          data-orb=""
          value={props.connectionName || props.suggestedName}
          maxlength="80"
          onInput={(event) => props.onNameInput(event.currentTarget.value)}
          placeholder="e.g. VS Code"
          class={[CONTROL, 'h-(--orb-control-md) border-orb-line-2']}
        />
        <span class="mt-1 block text-orb-sm text-orb-text-3">
          You'll manage and revoke it by this name.
        </span>
      </label>
      <div class="border-t border-orb-line pt-orb-3">
        <p class="mb-orb-2 font-medium">What the agent can do</p>
        <div class="mb-orb-3">
          <Checkbox
            label="Everything (full power — not recommended)"
            checked={props.grantAll}
            onChange={(checked) => props.onGrantAll(checked)}
          />
        </div>
        <Show when={!props.grantAll}>
          <PermissionPicker
            selection={props.permissions}
            workspaces={props.workspaces}
            onChange={props.onPermissionsChange}
          />
        </Show>
        <p class="mt-orb-2 text-orb-sm text-orb-text-2">
          <Show
            when={props.grantAll}
            fallback="Direct messages and channels are off until you tick them for a workspace."
          >
            This includes your direct messages and channels, with what others wrote to you there.
          </Show>
        </p>
      </div>
    </div>
  );
}
