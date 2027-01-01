// One file, as large as there is room for: a picture, a video or a PDF. In a
// dialog over the page, or as the page its link opens.
import { Match, Switch } from 'solid-js';

import type { FileInfo } from '../../lib/files';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { openTab } from '../ui/pointer-menu';
import { copyFileLink, saveFile } from './save-file';

/** Phones show only the first page of a PDF inside a page, or nothing. */
const showsPdf = () =>
  navigator.pdfViewerEnabled !== false && !window.matchMedia('(pointer: coarse)').matches;

export function FileBody(props: { file: FileInfo; url: string }) {
  const kind = () =>
    props.file.mime === 'application/pdf' ? 'pdf' : props.file.mime.split('/')[0];
  return (
    <Switch
      fallback={
        <p class="py-orb-6 text-center text-orb-text-2">
          <span class="mb-orb-3 flex justify-center">
            <Icon name="file" size={32} />
          </span>
          <Button variant="secondary" onClick={() => openTab(props.url)}>
            Open {props.file.name}
          </Button>
        </p>
      }
    >
      <Match when={kind() === 'image'}>
        <img
          src={props.url}
          alt={props.file.name}
          class="mx-auto max-h-[75vh] max-w-full rounded-orb-sm object-contain"
        />
      </Match>
      <Match when={kind() === 'video'}>
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- people's own videos have no captions */}
        <video
          src={props.url}
          controls
          autoplay
          playsinline
          aria-label={props.file.name}
          class="mx-auto max-h-[75vh] max-w-full rounded-orb-sm bg-black"
        />
      </Match>
      <Match when={kind() === 'audio'}>
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- people's own recordings */}
        <audio src={props.url} controls aria-label={props.file.name} class="w-full" />
      </Match>
      <Match when={kind() === 'pdf' && showsPdf()}>
        <iframe
          src={`${props.url}#navpanes=0`}
          title={props.file.name}
          class="h-[75vh] w-full rounded-orb-sm border border-orb-line bg-white"
        />
      </Match>
    </Switch>
  );
}

export function FileActions(props: { file: FileInfo; url: string }) {
  return (
    <>
      <Button variant="secondary" onClick={() => void copyFileLink(props.file.id)}>
        Copy link
      </Button>
      <Button variant="secondary" onClick={() => saveFile(props.url, props.file.name)}>
        Download
      </Button>
    </>
  );
}

export default function FileLarge(props: { file: FileInfo; url: string; onClose: () => void }) {
  return (
    <Dialog
      open
      title={props.file.name}
      size="lg"
      onClose={props.onClose}
      actions={<FileActions file={props.file} url={props.url} />}
    >
      <FileBody file={props.file} url={props.url} />
    </Dialog>
  );
}
