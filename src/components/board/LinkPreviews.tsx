// Under a message or comment: what its first web links lead to.
import { For, Show, createMemo, createSignal, onSettled } from 'solid-js';

import { knownPreview, linkPreview, type LinkPreview } from '../../lib/link-preview';
import { previewLinks } from '../../lib/preview-links';
import { Skeleton } from '../ui/Feedback';
import { FOCUS } from '../ui/styles';

// Always this high, also while it loads: the conversation must not jump.
const BOX = 'h-18 w-80 max-w-full rounded-orb-md';

function Preview(props: { url: string }) {
  // Undefined: not known yet.
  const [preview, setPreview] = createSignal<LinkPreview | null | undefined>(
    knownPreview(props.url),
  );
  const [broken, setBroken] = createSignal(false);
  onSettled(() => {
    let here = true;
    void linkPreview(props.url).then((found) => here && setPreview(found));
    return () => {
      here = false;
    };
  });
  return (
    <Show when={preview() !== undefined} fallback={<Skeleton class={BOX} />}>
      <Show when={preview()}>
        {(it) => (
          <a
            href={props.url}
            target="_blank"
            rel="noopener noreferrer"
            data-link-preview
            class={[
              BOX,
              FOCUS,
              'flex overflow-hidden border border-orb-line bg-orb-surface text-left hover:border-orb-line-2',
            ]}
          >
            <span class="flex min-w-0 flex-1 flex-col justify-center px-orb-3">
              <span class="truncate text-orb-xs text-orb-text-3">{it().site}</span>
              <span class="truncate text-orb-md font-medium text-orb-text">{it().title}</span>
              <span class="truncate text-orb-sm text-orb-text-2">{it().description}</span>
            </span>
            <Show when={!broken() && it().image}>
              {(image) => (
                <img
                  src={image()}
                  alt=""
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  class="h-full w-24 shrink-0 border-l border-orb-line object-cover"
                  onError={() => setBroken(true)}
                />
              )}
            </Show>
          </a>
        )}
      </Show>
    </Show>
  );
}

export function LinkPreviews(props: { body: string; mine?: boolean }) {
  const links = createMemo(() => previewLinks(props.body, window.location.host));
  return (
    <Show when={links().length > 0}>
      <div
        class={[
          'mt-orb-1 flex max-w-full flex-col gap-orb-1 empty:hidden',
          { 'items-end': !!props.mine },
        ]}
      >
        <For each={links()}>{(url) => <Preview url={url} />}</For>
      </div>
    </Show>
  );
}
