// Files as they are read: small where they were put, large over the page when
// pressed.
import { For, Match, Show, Switch, createEffect, createSignal, lazy } from 'solid-js';
import type { JSX } from '@solidjs/web';

import { fileKind, fileSize, type FileRef } from '../../lib/file-refs';
import { knownFile, wantFiles, type FileInfo } from '../../lib/files';
import { track } from '../../lib/telemetry';
import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';
import { LazyPanel } from '../LazyPanel';

const FileLarge = lazy(() => import('./FileLarge'));

const FRAME = 'rounded-orb-md border border-orb-line bg-orb-surface';

export function FileView(props: { file: FileRef; actions?: JSX.Element }) {
  const [large, setLarge] = createSignal(false);
  const [broken, setBroken] = createSignal(false);
  const info = () => knownFile(props.file.id);
  const url = () => (broken() ? null : info()?.url);
  const kind = () => info()?.mime.split('/')[0];
  const open = () => {
    track('file_opened', { kind: fileKind(info()?.mime ?? '') });
    setLarge(true);
  };
  /** The room it will need, before it is there. */
  const shape = (it: FileInfo | undefined) =>
    it?.width && it.height
      ? {
          'aspect-ratio': `${it.width} / ${it.height}`,
          width: `${Math.round(Math.min(320, it.width, (240 * it.width) / it.height))}px`,
        }
      : undefined;
  return (
    <div
      data-file={props.file.id}
      data-file-name={props.file.name}
      data-file-url={url() ?? undefined}
      class="flex max-w-full items-start gap-orb-1"
    >
      <Switch
        fallback={
          <button
            type="button"
            disabled={!url()}
            aria-label={`Open ${props.file.name}`}
            class={[
              FRAME,
              FOCUS,
              'flex w-72 max-w-full min-w-0 items-center gap-orb-2 px-orb-3 py-orb-2 text-left',
              { 'hover:border-orb-line-2': !!url() },
            ]}
            onClick={open}
          >
            <Icon name="file" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-orb-md font-medium text-orb-text">
                {props.file.name}
              </span>
              <span class="block text-orb-xs text-orb-text-3">
                {info()
                  ? `${fileSize(info()!.size)}${url() ? '' : ' · needs a connection'}`
                  : 'Not available'}
              </span>
            </span>
          </button>
        }
      >
        <Match when={kind() === 'image' && url()}>
          {(src) => (
            <button
              type="button"
              class={[FRAME, FOCUS, 'max-w-full cursor-zoom-in overflow-hidden']}
              style={shape(info())}
              aria-label={`Open ${props.file.name}`}
              onClick={open}
            >
              <img
                src={src()}
                alt={props.file.name}
                loading="lazy"
                class="size-full object-cover"
                onError={() => setBroken(true)}
              />
            </button>
          )}
        </Match>
        <Match when={kind() === 'video' && url()}>
          {(src) => (
            <button
              type="button"
              class={[
                FRAME,
                FOCUS,
                'relative aspect-video w-80 max-w-full cursor-pointer overflow-hidden bg-black',
              ]}
              aria-label={`Play ${props.file.name}`}
              onClick={open}
            >
              {/* The time asks for a picture: a phone shows none by itself. */}
              <video
                src={`${src()}#t=0.1`}
                preload="metadata"
                muted
                playsinline
                aria-hidden="true"
                tabindex="-1"
                class="pointer-events-none size-full object-contain"
                onError={() => setBroken(true)}
              />
              <span class="absolute inset-0 m-auto flex size-12 items-center justify-center rounded-full bg-black/60 text-white">
                <svg
                  viewBox="0 0 24 24"
                  width="24"
                  height="24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M8 5v14l11-7z" />
                </svg>
              </span>
            </button>
          )}
        </Match>
        <Match when={kind() === 'audio' && url()}>
          {(src) => (
            <div class="w-72 max-w-full">
              <p class="truncate text-orb-sm text-orb-text-2">{props.file.name}</p>
              {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- people's own recordings */}
              <audio
                src={src()}
                controls
                preload="metadata"
                aria-label={props.file.name}
                class="mt-orb-1 h-9 w-full"
                onError={() => setBroken(true)}
              />
            </div>
          )}
        </Match>
      </Switch>
      {props.actions}
      <Show when={large() && info()}>
        {(file) => (
          <Show when={url()}>
            {(src) => (
              <LazyPanel name="file" route="app" what="this file" onFail={() => setLarge(false)}>
                <FileLarge file={file()} url={src()} onClose={() => setLarge(false)} />
              </LazyPanel>
            )}
          </Show>
        )}
      </Show>
    </div>
  );
}

/** The files of a message, under its text. */
export function MessageFiles(props: { files: FileRef[]; row: string; mine: boolean }) {
  createEffect(
    // Again when the message has its lasting id: only then may others read them.
    () => [props.files.map((file) => file.id).join(), props.row] as const,
    ([ids]) => {
      if (ids) wantFiles(ids.split(','));
    },
  );
  return (
    <Show when={props.files.length > 0}>
      <div class={['mt-orb-1 flex max-w-full flex-col gap-orb-1', { 'items-end': props.mine }]}>
        <For each={props.files} keyed={(file) => file.id}>
          {(file) => <FileView file={file()} />}
        </For>
      </div>
    </Show>
  );
}
