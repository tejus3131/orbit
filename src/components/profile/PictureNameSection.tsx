// Extracted from the profile route (card #137): the picture & name
// panel — the picture field and the display-name form. The signed-in profile
// comes in as the Show accessor (`profile`). Account-level ops (#255): offline they
// disable with the why beside them.
import { Show, createMemo, createSignal } from 'solid-js';

import { getMe } from '../../lib/auth';
import { updateProfile } from '../../lib/profile';
import { getMyWorkspaces } from '../../lib/workspaces';
import { broadcastMemberRenamed } from '../../lib/workspace-relay';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { Button } from '../ui/Button';
import { CONTROL } from '../ui/styles';
import { OfflineNote } from '../OfflineNote';
import { PictureField } from './PictureField';
import { Section } from './Section';
import type { MeProfile } from '../../lib/auth';

export function PictureNameSection(props: { profile: () => MeProfile }) {
  const me = createMemo(() => getMe());
  const offline = useOffline();

  // ── profile form ──────────────────────────────────────────────────────
  const [saving, setSaving] = createSignal(false);
  const [saveError, setSaveError] = createSignal<string | null>(null);
  const [saved, setSaved] = createSignal(false);

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      // A mutation revalidates the route queries — `me` refreshes itself.
      const data = new FormData(form);
      const displayName = String(data.get('display_name') ?? '');
      await updateProfile({ displayName });
      // The one-frame propagation (#134): the saved name is announced to
      // every workspace this member belongs to (the #136 invite-accept
      // pattern — the profile page mounts no workspace relay of its
      // own). Sent after the write resolved; observers apply it as a
      // display hint their durable poll reconciles. Fire-and-forget: a
      // missed announce costs one poll beat, never the save.
      const profile = me();
      if (profile) {
        void (async () => {
          try {
            const workspaces = await getMyWorkspaces();
            await broadcastMemberRenamed(
              workspaces.map((workspace) => workspace.id),
              { userId: profile.id, displayName: displayName.trim().slice(0, 80) || null },
            );
          } catch {
            // Best effort — the durable poll converges the name anyway.
          }
        })();
      }
      setSaved(true);
    } catch (error) {
      setSaveError(errorMessage(error, 'Could not save your profile'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section title="Picture and name">
      <PictureField profile={props.profile} />

      <form class="mt-orb-5 flex max-w-sm flex-col gap-orb-2" onSubmit={save}>
        <label class="flex flex-col gap-orb-1 font-medium">
          Display name
          <input
            data-orb=""
            class={[CONTROL, 'h-(--orb-control-md) border-orb-line-2 font-normal']}
            name="display_name"
            defaultValue={props.profile().display_name ?? ''}
            placeholder="Ada Lovelace"
            maxlength="80"
          />
          <span class="text-orb-sm font-normal text-orb-text-3">
            This is what teammates see, and how @mentions label you.
          </span>
        </label>
        <div class="flex items-center gap-orb-3">
          <Button type="submit" busy={saving()} disabled={offline()}>
            {saving() ? 'Saving…' : 'Save changes'}
          </Button>
          <OfflineNote />
          <Show when={saved() && !saveError()}>
            <span role="status" class="orb-done text-orb-success">
              Saved
            </span>
          </Show>
          <Show when={saveError()}>
            <p role="alert" class="text-orb-danger">
              {saveError()}
            </p>
          </Show>
        </div>
      </form>
    </Section>
  );
}
