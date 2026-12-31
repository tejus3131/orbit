// Invite people by email, one or several at once (journeys: People P1).
// Invites are server-minted (id + token only exist after the response), so
// offline there is nothing to queue: the button that opens this is disabled.
import { For, Show, createSignal } from 'solid-js';

import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { inviteMember, type InviteRole } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { captureTeammateInvited } from '../../lib/telemetry';
import { useOffline } from '../../lib/use-offline';
import { showToast } from '../../lib/toasts';
import { OfflineNote } from '../OfflineNote';

export type RelayInvite = (
  result: { id: string; token: string; createdAt: string; expiresAt: string },
  email: string,
  role: InviteRole,
) => void;

/** Addresses from free text: commas, semicolons, spaces or new lines. */
export const parseEmails = (text: string) => [
  ...new Set(
    text
      .split(/[\s,;]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  ),
];

/** The first entry that isn't an address at all. */
export const malformedEmail = (emails: string[]) =>
  emails.find((email) => !/^[^@]+@[^@]+\.[^@]+$/.test(email));

/** The first address the workspace's allowlist would refuse. */
export const blockedEmail = (emails: string[], domains: string[]) =>
  domains.length === 0
    ? undefined
    : emails.find((email) => !domains.includes(email.split('@')[1] ?? ''));

type Sent = { email: string; link: string | null };

export async function copyLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    showToast({ message: 'Link copied' });
  } catch {
    showToast({ message: 'Could not copy — select the link text instead.', tone: 'danger' });
  }
}

export function InviteDialog(props: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  inviteDomains: string[];
  /** Apply + relay a fresh invite. */
  onRelayInvite: RelayInvite;
}) {
  const offline = useOffline();
  const [text, setText] = createSignal('');
  const [role, setRole] = createSignal<InviteRole>('member');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [sent, setSent] = createSignal<Sent[]>([]);

  const close = () => {
    setText('');
    setError(null);
    setSent([]);
    props.onClose();
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const emails = parseEmails(text());
    if (emails.length === 0) return;
    // Check them all before sending any.
    const malformed = malformedEmail(emails);
    if (malformed) {
      setError(`${malformed} isn't an email address. Nothing was sent.`);
      return;
    }
    const blocked = blockedEmail(emails, props.inviteDomains);
    if (blocked) {
      setError(`${blocked} is outside the allowed domains: ${props.inviteDomains.join(', ')}`);
      return;
    }
    setBusy(true);
    setError(null);
    const chosen = role();
    let done = 0;
    try {
      for (const email of emails) {
        const result = await inviteMember({
          workspaceId: props.workspaceId,
          email,
          role: chosen,
        });
        done++;
        captureTeammateInvited({ channel: result.emailed ? 'email' : 'link' });
        props.onRelayInvite(result, email, chosen);
        setSent((list) => [...list, { email, link: result.emailed ? null : result.acceptUrl }]);
      }
      setText('');
    } catch (cause) {
      // The ones that went through stay sent; keep the rest to retry.
      setText(emails.slice(done).join(', '));
      setError(`${emails[done]}: ${errorMessage(cause, 'Could not send the invitation')}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} title="Invite people" size="md" onClose={close}>
      <form class="flex flex-col gap-orb-3" onSubmit={submit}>
        <Field label="Email addresses" hint="Separate several with commas.">
          <Input
            type="text"
            inputmode="email"
            autocomplete="off"
            required
            disabled={offline()}
            placeholder="teammate@company.com"
            value={text()}
            onInput={setText}
          />
        </Field>
        <div class="flex items-end justify-between gap-orb-3">
          <div class="w-36">
            <Field label="Role">
              <Select
                aria-label="Invite role"
                value={role()}
                disabled={offline()}
                options={[
                  { value: 'member', label: 'Member' },
                  { value: 'admin', label: 'Admin' },
                ]}
                onChange={(value) => setRole(value as InviteRole)}
              />
            </Field>
          </div>
          <Button type="submit" busy={busy()} disabled={offline()}>
            {busy() ? 'Inviting…' : 'Invite'}
          </Button>
        </div>
        <OfflineNote />
        <Show when={error()}>
          <p role="alert" class="text-orb-sm text-orb-danger">
            {error()}
          </p>
        </Show>
      </form>
      <Show when={sent().length > 0}>
        <ul class="mt-orb-4 flex flex-col gap-orb-3 border-t border-orb-line pt-orb-3">
          <For each={sent()}>
            {(invite) => (
              <li>
                <Show when={invite.link} fallback={<p>Invite emailed to {invite.email}</p>}>
                  {(link) => (
                    <>
                      <p class="text-orb-sm text-orb-text-2">
                        Email isn't set up — send {invite.email} this link:
                      </p>
                      <div class="mt-orb-1 flex items-center gap-orb-2">
                        <Input readonly={true} value={link()} aria-label="Invite link" />
                        <Button variant="secondary" onClick={() => void copyLink(link())}>
                          Copy
                        </Button>
                      </div>
                    </>
                  )}
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Dialog>
  );
}
