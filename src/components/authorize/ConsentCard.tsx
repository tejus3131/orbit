// Extracted from the MCP authorize route (card #137): the consent card —
// what the agent will be able to do, the connection's name, the
// grant-all shortcut and the permission picker. Render-only: props in,
// events out; the name, grant-all and selection state live in the route
// and its consent hook.
import { Show } from 'solid-js';

import { PermissionPicker } from '../PermissionPicker';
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
    <div class="mt-6 space-y-3 rounded-2xl border border-neutral-200 p-5 text-sm dark:border-neutral-800">
      <p class="leading-relaxed text-neutral-600 dark:text-neutral-300">
        This agent will be able to act <strong>as you</strong> in {brand.name}: read and edit your
        boards, cards, comments and chats, manage your teams and notifications — everything you can
        do, under the same permissions. You can revoke it any time on your{' '}
        <a
          href="/home/agents"
          class="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
        >
          Profile → MCP connections
        </a>{' '}
        page.
      </p>
      <p class="text-neutral-500 dark:text-neutral-400">
        Callback host: <span class="font-mono">{props.callbackHost}</span>
      </p>
      <label class="block">
        <span class="mb-1 block font-medium">Name this connection</span>
        <input
          type="text"
          value={props.connectionName || props.suggestedName}
          maxlength="80"
          onInput={(event) => props.onNameInput(event.currentTarget.value)}
          placeholder="e.g. VS Code"
          class="w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
        />
        <span class="mt-1 block text-xs text-neutral-400">
          Shows on your Profile page — you'll revoke and manage it by this name.
        </span>
      </label>
      <div class="border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <p class="mb-2 font-medium">What the agent can do</p>
        <label class="mb-3 flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={props.grantAll}
            onChange={(event) => props.onGrantAll(event.currentTarget.checked)}
          />
          Everything (full power — not recommended)
        </label>
        <Show when={!props.grantAll}>
          <PermissionPicker
            selection={props.permissions}
            workspaces={props.workspaces}
            onChange={props.onPermissionsChange}
          />
        </Show>
      </div>
    </div>
  );
}
