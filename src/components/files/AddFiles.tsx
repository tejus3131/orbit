// The paperclip, and what was added so far, for a text box or a card.
import { For, Show } from 'solid-js';

import { FILE_TYPES } from '../../lib/file-refs';
import { IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';
import type { Uploads } from './uploads';

export function AddFilesButton(props: { uploads: Uploads; label?: string }) {
  let input!: HTMLInputElement;
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={FILE_TYPES.join(',')}
        onChange={() => {
          props.uploads.add([...(input.files ?? [])]);
          // The same file can be picked again.
          input.value = '';
        }}
      />
      <IconButton
        size="sm"
        icon="paperclip"
        label={props.label ?? 'Add files'}
        title={props.label ?? 'Add files'}
        onClick={() => input.click()}
      />
    </>
  );
}

export function FileTray(props: { uploads: Uploads; label?: string }) {
  return (
    <>
      <Show when={props.uploads.over()}>
        <p class="mb-orb-2 rounded-orb-md border border-dashed border-orb-accent px-orb-3 py-orb-2 text-center text-orb-sm text-orb-text-2">
          Drop to add
        </p>
      </Show>
      <Show when={props.uploads.list().length > 0}>
        <ul class="mb-orb-2 flex flex-wrap gap-orb-2" aria-label={props.label ?? 'Files to send'}>
          <For each={props.uploads.list()}>
            {(entry) => (
              <li
                class={[
                  'flex max-w-56 items-center gap-orb-2 rounded-orb-md border border-orb-line bg-orb-surface py-orb-1 pr-orb-1 pl-orb-2 text-orb-sm',
                  { 'orb-wait': !entry.info },
                ]}
                aria-busy={entry.info ? undefined : 'true'}
              >
                <Show
                  when={entry.info?.mime.startsWith('image/') && entry.info.url}
                  fallback={<Icon name="file" />}
                >
                  {(url) => <img src={url()} alt="" class="size-6 rounded-orb-xs object-cover" />}
                </Show>
                <span class="min-w-0 truncate">{entry.name}</span>
                <IconButton
                  size="sm"
                  icon="x"
                  label={`Remove ${entry.name}`}
                  onClick={() => props.uploads.remove(entry.key)}
                />
              </li>
            )}
          </For>
        </ul>
      </Show>
    </>
  );
}
