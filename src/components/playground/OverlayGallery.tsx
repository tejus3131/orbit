import { createSignal } from 'solid-js';

import { askFirst } from '../../lib/confirm';
import { EmojiPicker } from '../status/EmojiPicker';
import { Button } from '../ui/Button';
import { DatePicker } from '../ui/DatePicker';
import { Dialog, Sheet } from '../ui/Dialog';
import { Field, Input } from '../ui/Input';
import { Menu, Popover } from '../ui/Popover';
import { TimePicker } from '../ui/TimePicker';
import { ToastRegion, type ToastData } from '../ui/Toast';
import { Row } from './GalleryParts';

export function OverlayGallery() {
  const [dialog, setDialog] = createSignal(false);
  const [emoji, setEmoji] = createSignal('');
  const [day, setDay] = createSignal('');
  const [time, setTime] = createSignal('09:00');
  const [sheet, setSheet] = createSignal(false);
  const [toast, setToast] = createSignal<ToastData | null>(null);
  const say = (message: string) => setToast({ message });
  return (
    <>
      <Row label="Menu and popover — arrows move, Esc closes">
        <Menu
          button="Card actions"
          items={[
            { label: 'Finish', icon: 'check-circle', shortcut: 'E', onSelect: () => say('Done') },
            { label: 'Copy link', icon: 'link', onSelect: () => say('Link copied') },
            { label: 'Locked', icon: 'lock', disabled: true, onSelect: () => {} },
            { label: 'Delete', icon: 'trash', danger: true, onSelect: () => say('Deleted') },
          ]}
        />
        <Menu
          button="Notify me"
          title="Notify me about"
          items={[
            { label: 'Everything', hint: 'Each message', checked: false, onSelect: () => {} },
            { label: 'Mentions', hint: 'You or your teams', checked: true, onSelect: () => {} },
          ]}
        />
        <Popover button="Who can see this?">Everyone in the workspace.</Popover>
        <EmojiPicker value={emoji()} onPick={setEmoji} />
        <span class="w-40">
          <DatePicker label="Day" value={day()} onChange={setDay} />
        </span>
        <span class="w-28">
          <TimePicker label="Time" value={time()} onChange={setTime} />
        </span>
      </Row>
      <Row label="Dialog and sheet">
        <Button variant="secondary" onClick={() => setDialog(true)}>
          Open dialog
        </Button>
        <Button variant="secondary" onClick={() => setSheet(true)}>
          Open sheet
        </Button>
        <Dialog
          open={dialog()}
          title="Rename board"
          onClose={() => setDialog(false)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setDialog(false)}>
                Cancel
              </Button>
              <Button onClick={() => setDialog(false)}>Save</Button>
            </>
          }
        >
          <Field label="Name">
            <Input value="Roadmap" />
          </Field>
        </Dialog>
        <Sheet open={sheet()} title="Board settings" onClose={() => setSheet(false)}>
          A sheet holds more than a dialog, and comes from the right.
        </Sheet>
      </Row>
      <Row label="Before something is taken away — always this dialog">
        <Button
          variant="secondary"
          onClick={() =>
            askFirst({
              title: 'Delete “Doing”?',
              body: 'The list goes away for everyone on this board.',
              note: "This can't be undone.",
              action: 'Delete list',
              run: () => say('Deleted'),
            })
          }
        >
          Delete list…
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            askFirst({
              title: 'Delete Acme?',
              body: "This can't be undone.",
              typed: 'Acme',
              action: 'Delete workspace',
              run: () =>
                Promise.reject(new Error('Retire the boards that still hold cards first.')),
            })
          }
        >
          Typed, then refused…
        </Button>
      </Row>
      <Row label="Toasts — one at a time; a failure stays">
        <Button
          variant="secondary"
          onClick={() =>
            setToast({
              message: 'Finished #12',
              action: { label: 'Undo', run: () => {} },
            })
          }
        >
          Show toast
        </Button>
        <Button
          variant="secondary"
          onClick={() => setToast({ message: 'That change was not saved', tone: 'danger' })}
        >
          Show failure
        </Button>
        <ToastRegion toast={toast()} onDismiss={() => setToast(null)} />
      </Row>
    </>
  );
}
