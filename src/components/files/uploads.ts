// The files being added in one text box: picked, dropped or pasted.
import { createSignal, onCleanup, untrack } from 'solid-js';

import { MOST_FILES, fileKind, type FileRef } from '../../lib/file-refs';
import { addFile, knownFile, removeFile, type FileInfo, type FilePlace } from '../../lib/files';
import { track } from '../../lib/telemetry';
import { showToast } from '../../lib/toasts';

/** `kept`: it is in the message already, and only saving the message removes it. */
export type Upload = { key: number; name: string; info: FileInfo | null; kept?: boolean };

const inMessage = ({ id, name }: FileRef, key: number): Upload => ({
  key,
  name,
  kept: true,
  info: knownFile(id) ?? {
    id,
    name,
    mime: '',
    size: 0,
    width: null,
    height: null,
    uploader: '',
    url: null,
  },
});

const placeOf = (to: FilePlace) =>
  'cardId' in to
    ? to.onCard
      ? 'card'
      : 'comment'
    : 'channelId' in to
      ? 'conversation'
      : 'board_chat';

const carries = (data: DataTransfer | null) => !!data && [...data.types].includes('Files');

/** `editing`: the files of the message being changed. */
export function createUploads(place: () => FilePlace | null, editing?: readonly FileRef[]) {
  const start = untrack(() => (editing ?? []).map((file, at) => inMessage(file, -1 - at)));
  const [list, setList] = createSignal<Upload[]>(start);
  const [over, setOver] = createSignal(false);
  let next = 0;
  let gone = false;
  let sent = false;
  onCleanup(() => {
    gone = true;
    // An edit that was given up: what was added for it goes.
    if (editing && !sent) for (const entry of untrack(list)) drop(entry);
  });
  const drop = ({ info, kept }: Upload) => {
    if (info && !kept) void removeFile(info.id).catch(() => {});
  };
  const say = (message: string) => showToast({ message, tone: 'danger' });

  const add = (files: readonly File[]) => {
    const to = place();
    if (!to) return;
    const room = MOST_FILES - list().length;
    if (files.length > room) say(`At most ${MOST_FILES} files in one message.`);
    for (const file of files.slice(0, Math.max(0, room))) {
      const added = (ok: boolean) =>
        track('file_added', { place: placeOf(to), kind: fileKind(file.type), ok });
      const key = (next += 1);
      setList((all) => [...all, { key, name: file.name || 'file', info: null }]);
      addFile(file, to).then(
        (info) => {
          added(true);
          // Taken out, or the box closed, while it was on its way.
          if (gone || !list().some((entry) => entry.key === key))
            return void removeFile(info.id).catch(() => {});
          setList((all) => all.map((entry) => (entry.key === key ? { ...entry, info } : entry)));
        },
        (error: unknown) => {
          added(false);
          if (gone) return;
          setList((all) => all.filter((entry) => entry.key !== key));
          say(error instanceof Error ? error.message : 'The file could not be added.');
        },
      );
    }
  };

  return {
    list,
    over,
    add,
    busy: () => list().some((entry) => !entry.info),
    refs: (): FileRef[] =>
      list().flatMap(({ info }) => (info ? [{ id: info.id, name: info.name }] : [])),
    remove: (key: number) => {
      const entry = list().find((one) => one.key === key);
      setList((all) => all.filter((one) => one.key !== key));
      if (entry) drop(entry);
    },
    /** It arrived where it belongs: only the entry goes. */
    settle: (key: number) => setList((all) => all.filter((one) => one.key !== key)),
    /** They went with the message. */
    clear: () => {
      sent = true;
      setList([]);
    },
    /** For the form around the box. Captured: the text box would take a pasted
     *  or dropped picture for text. */
    listen: (form: HTMLElement) => {
      const onPaste = (event: ClipboardEvent) => {
        const files = [...(event.clipboardData?.files ?? [])];
        // A copied table or web page brings its picture along; the words count.
        if (files.length === 0 || event.clipboardData?.types.includes('text/plain')) return;
        event.preventDefault();
        event.stopPropagation();
        add(files);
      };
      const onDrag = (event: DragEvent) => {
        if (!carries(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(event.type === 'dragover');
        if (event.type === 'drop') add([...(event.dataTransfer?.files ?? [])]);
      };
      const onLeave = (event: DragEvent) => {
        if (!form.contains(event.relatedTarget as Node | null)) setOver(false);
      };
      form.addEventListener('paste', onPaste, true);
      form.addEventListener('dragover', onDrag, true);
      form.addEventListener('drop', onDrag, true);
      form.addEventListener('dragleave', onLeave);
    },
  };
}

export type Uploads = ReturnType<typeof createUploads>;
