// Extracted from the profile route (card #137): the picture & name
// panel — the avatar upload/remove and the display-name form. Owns its
// signals and the profile/avatar ops; the signed-in profile comes in as
// the Show accessor (`profile`), the account read for the upload stays
// the route's `me` selector. Account-level ops (#255): offline they
// disable with the why beside them.
import { Show, createMemo, createSignal } from 'solid-js';

import { getMe } from '../../lib/auth';
import { uploadAvatar } from '../../lib/avatar';
import { setAvatarUrl, updateProfile } from '../../lib/profile';
import { getMyWorkspaces } from '../../lib/workspaces';
import { broadcastMemberRenamed } from '../../lib/workspace-relay';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { Avatar } from '../Avatar';
import { OfflineNote } from '../OfflineNote';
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

  // ── avatar ─────────────────────────────────────────────────────────────
  let fileInput: HTMLInputElement | undefined;
  const [avatarBusy, setAvatarBusy] = createSignal(false);
  const [avatarError, setAvatarError] = createSignal<string | null>(null);

  const onFile = async (event: Event) => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    const profile = me();
    if (!file || !profile) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const url = await uploadAvatar(profile.id, file);
      await setAvatarUrl(url); // mutation → revalidates `me`
    } catch (error) {
      setAvatarError(errorMessage(error, 'Upload failed — try again'));
    } finally {
      setAvatarBusy(false);
      input.value = ''; // lets picking the same file retry
    }
  };

  const removeAvatar = async () => {
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await setAvatarUrl(null);
    } catch (error) {
      setAvatarError(errorMessage(error, 'Could not remove the picture'));
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <Section title="Picture &amp; name">
      <div class="flex flex-col gap-5 sm:flex-row sm:items-center">
        <div class="relative shrink-0">
          <Avatar
            src={props.profile().avatar_url}
            name={props.profile().display_name}
            email={props.profile().email}
            size="lg"
          />
          <Show when={avatarBusy()}>
            <span class="absolute inset-0 flex items-center justify-center rounded-full bg-neutral-950/40 text-xs font-medium text-white">
              …
            </span>
          </Show>
        </div>
        <div class="space-y-2">
          <div class="flex gap-2">
            <button
              type="button"
              disabled={avatarBusy() || offline()}
              class="rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800"
              onClick={() => fileInput?.click()}
            >
              {props.profile().avatar_url ? 'Change picture' : 'Upload a picture'}
            </button>
            <Show when={props.profile().avatar_url}>
              <button
                type="button"
                disabled={avatarBusy() || offline()}
                class="rounded-lg px-3 py-1.5 text-sm font-medium text-neutral-500 hover:text-red-500 disabled:opacity-60"
                onClick={() => void removeAvatar()}
              >
                Remove
              </button>
            </Show>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            class="hidden"
            onChange={(event) => void onFile(event)}
          />
          <p class="text-xs text-neutral-400">
            PNG, JPG or WebP — cropped to a square automatically.
          </p>
          <Show when={avatarError()}>
            <p role="alert" class="text-sm text-red-600 dark:text-red-400">
              {avatarError()}
            </p>
          </Show>
        </div>
      </div>

      <form class="mt-6 flex flex-col gap-4" onSubmit={save}>
        <label class="flex flex-col gap-1.5 text-sm font-medium">
          Display name
          <input
            name="display_name"
            defaultValue={props.profile().display_name ?? ''}
            placeholder="Ada Lovelace"
            maxlength="80"
          />
          <span class="text-xs font-normal text-neutral-400">
            This is what teammates see — and how @mentions label you.
          </span>
        </label>
        <div class="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving() || offline()}
            class="w-fit rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {saving() ? 'Saving…' : 'Save changes'}
          </button>
          <OfflineNote />
          <Show when={saved() && !saveError()}>
            <span class="text-sm font-medium text-emerald-600 dark:text-emerald-400">Saved ✓</span>
          </Show>
          <Show when={saveError()}>
            <p role="alert" class="text-sm text-red-600 dark:text-red-400">
              {saveError()}
            </p>
          </Show>
        </div>
      </form>
    </Section>
  );
}
