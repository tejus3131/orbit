// Empty and failed. They must never look alike (journeys: Feel): empty
// invites with one button, a failure says what happened and offers Retry.
import type { JSX } from '@solidjs/web';
import { Show } from 'solid-js';

import { Button } from './Button';
import { Icon } from './Icon';
import type { IconName } from './icon-paths';

export function EmptyState(props: {
  icon?: IconName;
  title: string;
  body?: string;
  action?: JSX.Element;
}) {
  return (
    <div class="flex flex-col items-center gap-orb-2 px-orb-4 py-orb-6 text-center">
      <span class="text-orb-text-3">
        <Icon name={props.icon ?? 'tray'} size={32} />
      </span>
      <p class="text-orb-lg font-semibold text-orb-text">{props.title}</p>
      <Show when={props.body}>
        <p class="max-w-sm text-orb-md text-orb-text-2">{props.body}</p>
      </Show>
      {props.action}
    </div>
  );
}

export function ErrorState(props: {
  title: string;
  body: string;
  errorId?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      class="flex items-start gap-orb-3 rounded-orb-md bg-orb-danger-tint p-orb-4 text-orb-md"
    >
      <span class="text-orb-danger">
        <Icon name="warning-circle" size={20} />
      </span>
      <div class="flex flex-col items-start gap-orb-1">
        <p class="font-semibold text-orb-text">{props.title}</p>
        <p class="text-orb-text-2">{props.body}</p>
        <Show when={props.errorId}>
          <p class="font-orb-mono text-orb-xs text-orb-text-2">Error {props.errorId}</p>
        </Show>
        <Show when={props.onRetry}>
          <Button variant="secondary" size="sm" onClick={() => props.onRetry?.()}>
            Retry
          </Button>
        </Show>
      </div>
    </div>
  );
}
