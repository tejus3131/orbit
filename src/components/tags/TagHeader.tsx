// The tag page's header: the tag, what it means, the cards that carry it,
// and for owners/admins an Edit dialog (name and description) and merge.
import { Loading, Show, createSignal, lazy } from 'solid-js';

import { EmptyState } from '../ui/States';
import { LazyPanel } from '../LazyPanel';
import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import { Button, buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';
import type { TagEntity } from '../../lib/entity-store';
import type { createTagEdit } from './tag-edit';

// Only owners and admins have the menu; nobody else downloads it.
const Menu = lazy(() => import('../ui/Popover').then((m) => ({ default: m.Menu })));
const TagDialogs = lazy(() => import('./TagDialogs'));

export function TagHeader(props: {
  tag: TagEntity | null;
  /** The other tags of the workspace — merge targets. */
  others: { id: string; name: string }[];
  isAdmin: boolean;
  offline: boolean;
  edit: ReturnType<typeof createTagEdit>;
}) {
  const [editing, setEditing] = createSignal(false);
  const [merging, setMerging] = createSignal(false);
  return (
    // L5 rule 7 (card #118): the header sits in its own panel boundary.
    <PanelBoundary name="tag" route="tag">
      <Show when={props.tag} fallback={<EmptyState icon="tag" title="Tag not found" />}>
        {(tag) => (
          <header class="mb-orb-5 flex flex-wrap items-start gap-orb-3">
            <div class="min-w-0 flex-1 basis-48">
              <h1 class="truncate text-orb-xl font-semibold">#{tag().name}</h1>
              <p class="text-orb-md text-orb-text-2">
                {tag().description || 'No description yet.'}
              </p>
              <OfflineNote />
            </div>
            <div class="flex gap-orb-2">
              <a
                class={buttonClass('secondary')}
                href={`/search?tag=${encodeURIComponent(tag().name)}`}
              >
                Cards with this tag
              </a>
              <Show when={props.isAdmin}>
                <Button
                  variant="secondary"
                  title="Rename tag"
                  disabled={props.offline}
                  onClick={() => {
                    props.edit.setError(null);
                    setEditing(true);
                  }}
                >
                  Edit
                </Button>
                <Show when={props.others.length > 0}>
                  <LazyPanel name="tag-actions" route="tag" waiting={<span class="size-8" />}>
                    <Menu
                      variant="ghost"
                      label="Tag actions"
                      button={<Icon name="dots-three" />}
                      items={[
                        {
                          label: 'Merge into…',
                          disabled: props.offline,
                          onSelect: () => {
                            props.edit.setError(null);
                            props.edit.countCards();
                            setMerging(true);
                          },
                        },
                      ]}
                    />
                  </LazyPanel>
                </Show>
              </Show>
            </div>
          </header>
        )}
      </Show>

      {/* Loaded and mounted only while open: most visits never edit, and a
          closed dialog's copy would repeat the tag's name. */}
      <Show when={editing() || merging()}>
        <Loading fallback={null}>
          <TagDialogs
            tag={props.tag}
            others={props.others}
            offline={props.offline}
            edit={props.edit}
            editing={editing()}
            merging={merging()}
            onClose={() => {
              setEditing(false);
              setMerging(false);
            }}
          />
        </Loading>
      </Show>
    </PanelBoundary>
  );
}
