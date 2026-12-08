// One toast at a time, for something you couldn't otherwise tell, may want to
// undo, or that failed. A failure stays until dismissed; the rest leaves by
// itself, but not while you are on it.
import type { JSX } from '@solidjs/web';
import { Show, createEffect, createSignal } from 'solid-js';

import { Button, IconButton } from './Button';
import { Icon } from './Icon';

export type ToastData = {
  message: string;
  tone?: 'plain' | 'danger';
  action?: { label: string; run: () => void };
};

export const TOAST_MS = 6000;

export function ToastRegion(props: {
  toast: ToastData | null;
  onDismiss: () => void;
}): JSX.Element {
  const [held, setHeld] = createSignal(false);
  createEffect(
    () => ({ toast: props.toast, held: held() }),
    ({ toast, held }) => {
      if (!toast || held || toast.tone === 'danger') return;
      const timer = setTimeout(() => props.onDismiss(), TOAST_MS);
      return () => clearTimeout(timer);
    },
  );
  return (
    // Always in the page, so screen readers hear what appears inside it.
    <div
      role="status"
      class="pointer-events-none fixed inset-x-0 bottom-orb-5 z-(--orb-z-toast) flex justify-center px-orb-4"
    >
      <Show when={props.toast} keyed>
        {(toast) => (
          <div
            class="orb-toast pointer-events-auto flex max-w-md items-center gap-orb-3 rounded-orb-md border border-orb-line bg-orb-surface-2 py-orb-2 pr-orb-2 pl-orb-4 text-orb-md text-orb-text shadow-orb-2"
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocusIn={() => setHeld(true)}
            onFocusOut={() => setHeld(false)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') props.onDismiss();
            }}
          >
            <Show when={toast.tone === 'danger'}>
              <span class="text-orb-danger">
                <Icon name="warning-circle" />
              </span>
            </Show>
            <span>{toast.message}</span>
            <Show when={toast.action}>
              {(action) => (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    action().run();
                    props.onDismiss();
                  }}
                >
                  {action().label}
                </Button>
              )}
            </Show>
            <IconButton icon="x" label="Dismiss" size="sm" onClick={() => props.onDismiss()} />
          </div>
        )}
      </Show>
    </div>
  );
}
