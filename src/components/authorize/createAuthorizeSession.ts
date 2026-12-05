// Extracted from the MCP authorize route (card #137): the consent
// session — the signed-in probe, the workspace choices load with their
// read-only default selection, and the grant-all shortcut. This hook
// owns these signals; the route stays a wiring file (L5 rule 6). Pure
// code motion: the effects are exactly what they were when they lived
// in the route. The route must create this hook with `valid` already
// declared: on the SERVER, createEffect runs during render
// (serverEffect), so the accessors the effects read cannot be in their
// temporal dead zone — "Cannot access 'valid' before initialization"
// was this page's production 500.
import { createEffect, createSignal, type Accessor, type Setter } from 'solid-js';

import { listMyWorkspaceChoices, mcpAuthSignedIn, type WorkspaceChoice } from '../../lib/mcp-auth';
import {
  ACCOUNT_ENTITIES,
  defaultWorkspaceSelection,
  normalizeSelection,
  type PermissionSelection,
} from '../../lib/mcp-permissions';

export function createAuthorizeSession(options: { valid: Accessor<boolean> }) {
  const [signedIn, setSignedIn] = createSignal<boolean | null>(null);
  const [workspaces, setWorkspaces] = createSignal<WorkspaceChoice[]>([]);
  const [loaded, setLoaded] = createSignal(false);
  // The org → entity → action selection. Each workspace starts with the
  // read-only default set; the account bucket mirrors it.
  const [permissions, setPermissions] = createSignal<PermissionSelection>({
    workspaces: {},
    account: {},
  });
  const [grantAll, setGrantAll] = createSignal(false);

  // Signed-out gate: render the sign-in panel instead of a consent UI
  // that only fails later on Allow.
  createEffect(
    () => options.valid(),
    (ok) => {
      if (!ok || signedIn() !== null) return;
      void mcpAuthSignedIn().then(setSignedIn);
    },
  );

  // Offer the compartmentalization: scope the connection to specific
  // workspaces, loaded once the request shape is valid and signed in.
  createEffect(
    () => options.valid() && signedIn() === true,
    (ok) => {
      if (!ok || loaded()) return;
      setLoaded(true);
      void listMyWorkspaceChoices().then((list) => {
        setWorkspaces(list);
        // Every workspace starts ON with the read-only default; the user
        // narrows orgs and opts writes in per entity.
        // Defaults: every entity's read actions on — normalized so the
        // requirements (boards.read for card/chat reads) are visible in
        // the picker, not just pulled in silently at mint time.
        const defaults = normalizeSelection({
          workspaces: Object.fromEntries(list.map((ws) => [ws.id, defaultWorkspaceSelection()])),
          account: Object.fromEntries(
            ACCOUNT_ENTITIES.map((entity) => [
              entity.id,
              entity.actions.filter((a) => a.id === 'read').map((a) => a.id),
            ]),
          ),
        });
        setPermissions((current) => ({
          workspaces: Object.fromEntries(
            list.map((ws) => [ws.id, current.workspaces[ws.id] ?? defaults.workspaces[ws.id]]),
          ),
          account: Object.keys(current.account).length > 0 ? current.account : defaults.account,
        }));
      });
    },
  );

  return {
    signedIn,
    workspaces,
    permissions,
    setPermissions: setPermissions as Setter<PermissionSelection>,
    grantAll,
    setGrantAll: setGrantAll as Setter<boolean>,
  };
}
