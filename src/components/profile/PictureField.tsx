// Someone's picture and the way to change it, in the account pages and on the
// welcome page. Offline it is disabled.
import { Show, createSignal } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { uploadAvatar } from '../../lib/avatar';
import { askFirst } from '../../lib/confirm';
import { errorMessage } from '../../lib/error-message';
import { setAvatarUrl } from '../../lib/profile';
import { useOffline } from '../../lib/use-offline';
import { Avatar } from '../Avatar';
import { Button } from '../ui/Button';
import { Spinner } from '../ui/Feedback';

export function PictureField(props: { profile: () => MeProfile }) {
  const offline = useOffline();
  let fileInput: HTMLInputElement | undefined;
  const [avatarBusy, setAvatarBusy] = createSignal(false);
  const [avatarError, setAvatarError] = createSignal<string | null>(null);

  const onFile = async (event: Event) => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    const profile = props.profile();
    if (!file) return;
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
    setAvatarError(null);
    await setAvatarUrl(null);
  };

  return (
    <div class="flex flex-col gap-orb-4 sm:flex-row sm:items-center">
      <div class="relative w-fit shrink-0">
        <Avatar
          src={props.profile().avatar_url}
          name={props.profile().display_name}
          email={props.profile().email}
          size="lg"
        />
        <Show when={avatarBusy()}>
          <span role="status" class="absolute inset-0 flex items-center justify-center">
            <Spinner label="Saving picture" />
          </span>
        </Show>
      </div>
      <div class="flex flex-col gap-orb-2">
        <div class="flex gap-orb-2">
          <Button
            variant="secondary"
            disabled={avatarBusy() || offline()}
            onClick={() => fileInput?.click()}
          >
            {props.profile().avatar_url ? 'Change picture' : 'Upload a picture'}
          </Button>
          <Show when={props.profile().avatar_url}>
            <Button
              variant="ghost"
              disabled={avatarBusy() || offline()}
              onClick={() =>
                askFirst({
                  title: 'Remove your picture?',
                  body: 'Everyone sees your initials instead.',
                  note: 'You can upload one again.',
                  action: 'Remove picture',
                  run: removeAvatar,
                })
              }
            >
              Remove…
            </Button>
          </Show>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          class="hidden"
          onChange={(event) => void onFile(event)}
        />
        <p class="text-orb-sm text-orb-text-3">PNG, JPG or WebP, cropped to a square.</p>
        <Show when={avatarError()}>
          <p role="alert" class="text-orb-danger">
            {avatarError()}
          </p>
        </Show>
      </div>
    </div>
  );
}
