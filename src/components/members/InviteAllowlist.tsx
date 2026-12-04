// Extracted from the members route (card #137): the owners' invite
// domain allowlist — the read-only chip view and the row editor. A panel
// is its own module so the route stays a wiring file (L5 rule 6).
import { For, Show, createSignal } from 'solid-js';

import { updateInviteDomains, type WorkspaceRole } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';

export function InviteAllowlist(props: {
  workspaceId: string;
  inviteDomains: string[];
  myRole: WorkspaceRole | null;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  /** Mirror the saved policy on the workspace relay. */
  onRelayTeamOp: (payload: WorkspaceOpPayload) => void;
}) {
  // Invite domain allowlist (owners) — edited as a list of rows.
  // The policy only changes through the server — offline the editor
  // stays closed and the chips keep rendering.
  const offline = useOffline();
  const [domainsDraft, setDomainsDraft] = createSignal<string | null>(null);
  const [domainsBusy, setDomainsBusy] = createSignal(false);
  const domainRows = () =>
    (domainsDraft() ?? '')
      .split(',')
      .map((d) => d.trim())
      .filter(Boolean);
  const setDomainRow = (index: number, value: string) => {
    const rows = domainRows();
    rows[index] = value;
    setDomainsDraft(rows.join(','));
  };
  const removeDomainRow = (index: number) => {
    const rows = domainRows();
    rows.splice(index, 1);
    setDomainsDraft(rows.join(','));
  };
  const [newDomainRow, setNewDomainRow] = createSignal('');
  const commitNewDomainRow = () => {
    const clean = newDomainRow().trim().toLowerCase().replace(/^@/, '');
    if (!clean) return;
    const rows = domainRows();
    if (!rows.includes(clean)) rows.push(clean);
    setDomainsDraft(rows.join(','));
    setNewDomainRow('');
  };

  const saveDomains = async () => {
    if (domainsBusy()) return;
    setDomainsBusy(true);
    props.onError(null);
    try {
      const domains = (domainsDraft() ?? '')
        .split(/[\s,]+/)
        .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
        .filter(Boolean);
      await updateInviteDomains(props.workspaceId, domains);
      setDomainsDraft(null);
      props.onRelayTeamOp({ kind: 'ws-policy-changed', inviteDomains: domains });
      props.onNotice(
        domains.length > 0
          ? `Invites restricted to ${domains.join(', ')} ✓`
          : 'Invites open to any email address ✓',
      );
    } catch (cause) {
      props.onError(errorMessage(cause, 'Could not save the allowlist'));
    } finally {
      setDomainsBusy(false);
    }
  };

  return (
    <Show when={props.myRole === 'owner'}>
      <section class="mt-8 rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
            Invite allowlist <OfflineNote />
          </h2>
          <Show
            when={domainsDraft() !== null}
            fallback={
              <button
                type="button"
                disabled={offline()}
                class="rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-500 hover:border-indigo-400 hover:text-indigo-600 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-400"
                onClick={() => setDomainsDraft(props.inviteDomains.join(','))}
              >
                {props.inviteDomains.length > 0 ? 'Edit' : 'Restrict invites'}
              </button>
            }
          >
            <span class="flex items-center gap-2 text-xs">
              <button
                type="button"
                disabled={domainsBusy() || offline()}
                class="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                onClick={() => void saveDomains()}
              >
                {domainsBusy() ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                class="font-medium text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300"
                onClick={() => setDomainsDraft(null)}
              >
                Cancel
              </button>
            </span>
          </Show>
        </div>

        <Show
          when={domainsDraft() !== null}
          fallback={
            <div class="mt-3">
              <Show
                when={props.inviteDomains.length > 0}
                fallback={
                  <p class="text-xs text-neutral-400">Open — any email address can be invited.</p>
                }
              >
                <ul class="flex flex-wrap gap-2">
                  <For each={props.inviteDomains}>
                    {(domain) => (
                      <li class="rounded-lg bg-neutral-100 px-2.5 py-1 font-mono text-xs text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                        @{domain}
                      </li>
                    )}
                  </For>
                </ul>
                <p class="mt-2 text-xs text-neutral-400">
                  Only addresses at these domains can be invited.
                </p>
              </Show>
            </div>
          }
        >
          {/* The editor: one row per domain, an add row, save/cancel above. */}
          <ul class="mt-3 flex flex-col gap-1.5">
            <For each={domainRows()}>
              {(domain, index) => (
                <li class="flex items-center gap-2">
                  <span class="text-neutral-400">@</span>
                  <input
                    class="w-full font-mono text-xs"
                    placeholder="company.com"
                    value={domain}
                    onInput={(event) => setDomainRow(index(), event.currentTarget.value)}
                  />
                  <button
                    type="button"
                    title="Remove"
                    class="shrink-0 rounded-md px-1.5 py-1 text-xs text-neutral-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950"
                    onClick={() => removeDomainRow(index())}
                  >
                    ×
                  </button>
                </li>
              )}
            </For>
            <li class="flex items-center gap-2">
              <span class="text-neutral-400">@</span>
              <input
                class="w-full font-mono text-xs"
                placeholder="add a domain…"
                value={newDomainRow()}
                onInput={(event) => setNewDomainRow(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitNewDomainRow();
                  }
                }}
              />
              <button
                type="button"
                class="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950"
                onClick={commitNewDomainRow}
              >
                + Add
              </button>
            </li>
          </ul>
          <p class="mt-2 text-xs text-neutral-400">
            Empty list = any address may be invited. Saved as shown — one row per domain.
          </p>
        </Show>
      </section>
    </Show>
  );
}
