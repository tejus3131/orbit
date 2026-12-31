// The invite domain allowlist: owners add and remove domains, each saved at
// once; everyone else reads it.
import { For, Show, createSignal } from 'solid-js';

import { updateInviteDomains } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';
import { Button, IconButton } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Input } from '../ui/Input';
import { cleanDomain } from './invite-domains';
import { SettingsSection } from './SettingsSection';

export function InviteAllowlist(props: {
  workspaceId: string;
  inviteDomains: string[];
  isOwner: boolean;
  /** Mirror the saved policy on the workspace relay. */
  onRelayTeamOp: (payload: WorkspaceOpPayload) => void;
}) {
  const offline = useOffline();
  const [draft, setDraft] = createSignal('');
  const [invalid, setInvalid] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  /** The last domain, while we ask: without it anyone can be invited. */
  const [opening, setOpening] = createSignal<string | null>(null);
  const remove = (domain: string) => {
    if (props.inviteDomains.length === 1) setOpening(domain);
    else void save(props.inviteDomains.filter((d) => d !== domain));
  };

  const save = async (domains: string[]) => {
    if (busy()) return false;
    setBusy(true);
    let saved = false;
    try {
      await updateInviteDomains(props.workspaceId, domains);
      props.onRelayTeamOp({ kind: 'ws-policy-changed', inviteDomains: domains });
      saved = true;
    } catch (cause) {
      showToast({ message: errorMessage(cause, 'Could not save the domains'), tone: 'danger' });
    }
    setBusy(false);
    return saved;
  };

  const add = async (event: SubmitEvent) => {
    event.preventDefault();
    const domain = cleanDomain(draft());
    setInvalid(!domain);
    if (!domain) return;
    if (props.inviteDomains.includes(domain) || (await save([...props.inviteDomains, domain]))) {
      setDraft('');
    }
  };

  return (
    <SettingsSection
      title="Who can be invited"
      hint={
        props.inviteDomains.length > 0 ? 'Only addresses at these domains.' : 'Any email address.'
      }
    >
      <ul class="flex flex-col gap-orb-1">
        <For each={props.inviteDomains}>
          {(domain) => (
            <li class="flex items-center justify-between gap-orb-2 text-orb-md">
              <span class="min-w-0 truncate">@{domain}</span>
              <Show when={props.isOwner}>
                <IconButton
                  icon="x"
                  label={`Remove ${domain}`}
                  disabled={busy() || offline()}
                  onClick={() => remove(domain)}
                />
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show
        when={props.isOwner}
        fallback={<p class="text-orb-sm text-orb-text-2">Only owners can change this.</p>}
      >
        <form class="mt-orb-2 flex gap-orb-2" onSubmit={add}>
          <div class="w-72 min-w-0">
            <Input
              aria-label="Allowed domain"
              placeholder="company.com"
              value={draft()}
              invalid={invalid()}
              disabled={offline()}
              onInput={(value) => {
                setDraft(value);
                setInvalid(false);
              }}
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            busy={busy()}
            disabled={!draft().trim() || offline()}
          >
            Add domain
          </Button>
        </form>
        <Show when={invalid()}>
          <p role="alert" class="mt-orb-1 text-orb-sm text-orb-danger">
            That doesn't look like a domain.
          </p>
        </Show>
      </Show>
      <Show when={opening()}>
        {(domain) => (
          <Dialog
            open
            title="Let anyone be invited?"
            onClose={() => setOpening(null)}
            actions={
              <>
                <Button variant="ghost" onClick={() => setOpening(null)}>
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  disabled={busy() || offline()}
                  onClick={() => {
                    setOpening(null);
                    void save([]);
                  }}
                >
                  Remove domain
                </Button>
              </>
            }
          >
            <p>
              @{domain()} is the only allowed domain. Without it, any email address can be invited.
            </p>
          </Dialog>
        )}
      </Show>
    </SettingsSection>
  );
}
