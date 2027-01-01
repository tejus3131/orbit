// One notification as it comes in: who, where, and what was said.
import { Show } from 'solid-js';

import type { NotificationRow } from '../../lib/notifications';
import { Avatar } from '../ui/Avatar';
import { Button, IconButton } from '../ui/Button';
import { FOCUS } from '../ui/styles';

export type Toast = NotificationRow & { key: string; text: string; detail: string; busy?: boolean };

export default function ToastCard(props: {
  toast: Toast;
  onOpen: () => void;
  onDismiss: () => void;
  /** To an access request. */
  onAnswer: (grant: boolean) => void;
}) {
  return (
    <div class="pointer-events-auto flex flex-col gap-orb-2 rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-3 text-left text-orb-md text-orb-text shadow-orb-2 hover:border-orb-line-2">
      <div class="flex items-start gap-orb-3">
        <Avatar
          name={props.toast.actor_name ?? 'Someone'}
          src={props.toast.actor_photo ?? undefined}
          size={32}
        />
        <button
          type="button"
          class={['min-w-0 flex-1 rounded-orb-xs text-left', FOCUS]}
          onClick={() => props.onOpen()}
        >
          <span class="block font-medium break-words">{props.toast.text}</span>
          <Show when={props.toast.detail}>
            <span class="line-clamp-2 text-orb-sm break-words text-orb-text-2">
              {props.toast.detail}
            </span>
          </Show>
        </button>
        <IconButton icon="x" size="sm" label="Dismiss" onClick={() => props.onDismiss()} />
      </div>
      {/* Access requests are actionable right here — grant or deny
                without leaving the screen you're on. */}
      <Show when={props.toast.kind === 'access_request'}>
        <div class="flex gap-orb-2 pl-11">
          <Button size="sm" busy={props.toast.busy} onClick={() => props.onAnswer(true)}>
            Grant access
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={props.toast.busy}
            onClick={() => props.onAnswer(false)}
          >
            Deny
          </Button>
        </div>
      </Show>
    </div>
  );
}
