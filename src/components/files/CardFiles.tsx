// The files on a card, under its description.
import { For, Show, createEffect, createSignal, onSettled } from 'solid-js';

import { cardFiles, removeFile, type FileInfo } from '../../lib/files';
import { useOffline } from '../../lib/use-offline';
import { showToast } from '../../lib/toasts';
import { askFirst } from '../../lib/confirm';
import { IconButton } from '../ui/Button';
import { SectionTitle } from '../ui/SectionTitle';
import { AddFilesButton, FileTray } from './AddFiles';
import { FileView } from './FileView';
import { createUploads } from './uploads';

export function CardFiles(props: { cardId: string; canEdit: boolean }) {
  const offline = useOffline();
  const [files, setFiles] = createSignal<FileInfo[]>([]);
  const uploads = createUploads(() => ({ cardId: props.cardId, onCard: true }));
  const read = (cardId: string) => {
    void cardFiles(cardId).then(
      (list) => {
        if (cardId === props.cardId) setFiles(list);
      },
      () => {},
    );
  };
  createEffect(
    () => props.cardId,
    (cardId) => {
      setFiles([]);
      read(cardId);
    },
  );
  onSettled(() => {
    // What others added meanwhile.
    const again = () => read(props.cardId);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  });
  // One that arrived moves from the tray to the list.
  createEffect(
    () => uploads.list().find((entry) => entry.info),
    (done) => {
      if (!done?.info) return;
      const info = done.info;
      setFiles((all) => [...all, info]);
      uploads.settle(done.key);
    },
  );
  const remove = (file: FileInfo) =>
    askFirst({
      title: `Remove ${file.name}?`,
      body: 'It leaves the card for everybody.',
      note: "This can't be undone.",
      action: 'Remove file',
      run: () => {
        setFiles((all) => all.filter((one) => one.id !== file.id));
        removeFile(file.id).catch(() => {
          showToast({ message: `${file.name} could not be removed.`, tone: 'danger' });
          read(props.cardId);
        });
      },
    });
  const mayAdd = () => props.canEdit && !offline();
  return (
    <Show when={mayAdd() || files().length > 0}>
      <section ref={(el) => uploads.listen(el)}>
        <SectionTitle
          actions={
            <Show when={mayAdd()}>
              <AddFilesButton uploads={uploads} label="Add files to this card" />
            </Show>
          }
        >
          Files
        </SectionTitle>
        <FileTray uploads={uploads} />
        <div class="flex flex-col gap-orb-2">
          <For each={files()} keyed={(file) => file.id}>
            {(file) => (
              <FileView
                file={file()}
                actions={
                  <Show when={mayAdd()}>
                    <IconButton
                      size="sm"
                      icon="x"
                      label={`Remove ${file().name}`}
                      onClick={() => remove(file())}
                    />
                  </Show>
                }
              />
            )}
          </For>
        </div>
      </section>
    </Show>
  );
}
