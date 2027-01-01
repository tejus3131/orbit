// Under a message: the messages its links lead to, for everyone who reads it.
import { For, Show, createEffect, createMemo } from 'solid-js';

import { splitFiles } from '../../lib/file-refs';
import { renderMarkdown, type MarkdownContext } from '../../lib/markdown';
import { linksToMessage, sharedIn, wantShared } from '../../lib/shared-messages';
import { track } from '../../lib/telemetry';
import { MessageFiles } from '../files/FileView';
import { Avatar } from '../ui/Avatar';
import { FOCUS } from '../ui/styles';

const when = (at: string) =>
  new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export function SharedMessages(props: {
  /** The message they stand in; asked about once it is saved. */
  host: string;
  saved: boolean;
  body: string;
  mine: boolean;
  markdownContext: () => MarkdownContext;
  onBodyClick: (event: MouseEvent) => void;
}) {
  const links = createMemo(() => props.saved && linksToMessage(props.body));
  createEffect(
    () => (links() ? ([props.host, props.body] as const) : null),
    (one) => {
      if (one) wantShared(...one);
    },
  );
  const shared = () => (links() ? sharedIn(props.host, props.body) : []);
  return (
    <Show when={shared().length > 0}>
      <div class={['mt-orb-1 flex max-w-full flex-col gap-orb-1', { 'items-end': props.mine }]}>
        <For each={shared()} keyed={(one) => one.id}>
          {(one) => (
            <article
              data-shared-message={one().id}
              aria-label={`Message from ${one().author.name}`}
              class="w-96 max-w-full rounded-orb-md border border-orb-line bg-orb-surface px-orb-3 py-orb-2 text-left"
            >
              <p class="flex items-center gap-orb-2 text-orb-xs text-orb-text-2">
                <Avatar name={one().author.name} src={one().author.photo ?? undefined} size={20} />
                <span class="min-w-0 truncate font-semibold text-orb-text">
                  {one().author.name}
                  {one().agent ? '’s agent' : ''}
                </span>
                <time class="shrink-0">{when(one().at)}</time>
                <Show when={one().edited && !one().deleted}>
                  <span class="shrink-0 italic">(edited)</span>
                </Show>
              </p>
              <Show
                when={!one().deleted}
                fallback={
                  <p class="mt-orb-1 text-orb-sm text-orb-text-2 italic">
                    This message was deleted
                  </p>
                }
              >
                <Show when={splitFiles(one().body).text}>
                  {(text) => (
                    <div
                      class="prose-card mt-orb-1 max-h-60 overflow-y-auto text-orb-md break-words text-orb-text"
                      // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
                      innerHTML={renderMarkdown(text(), props.markdownContext())}
                      onClick={props.onBodyClick}
                    />
                  )}
                </Show>
                <MessageFiles files={splitFiles(one().body).files} row={one().id} mine={false} />
              </Show>
              <p class="mt-orb-1 truncate text-orb-xs text-orb-text-2">
                <Show when={one().canOpen} fallback={`From ${one().place}`}>
                  <a
                    href={`/m/${one().id}`}
                    onClick={() => track('link_opened', { kind: 'shared_message' })}
                    class={['rounded-orb-xs hover:text-orb-text hover:underline', FOCUS]}
                  >
                    Open in {one().place}
                  </a>
                </Show>
              </p>
            </article>
          )}
        </For>
      </div>
    </Show>
  );
}
