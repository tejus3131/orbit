// Extracted from the tag route (card #137): the description block —
// display prose, admins edit in place. Render-only: props in, events
// out; the editing state lives in the route's edit hook.
import { Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import type { TagEntity } from '../../lib/entity-store';

export function TagDescription(props: {
  tag: TagEntity | null;
  isAdmin: boolean;
  offline: boolean;
  editing: boolean;
  draft: string;
  setEditing: (value: boolean) => void;
  setDraft: (value: string) => void;
  save: () => void;
  error: string | null;
}) {
  // L5 rule 7 (card #118): the description sits in its own panel boundary.
  return (
    <PanelBoundary name="tag-description" route="tag">
      <div class="mt-4">
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold uppercase tracking-wide text-neutral-400">
            Description
          </span>
          <Show when={props.isAdmin && !props.editing}>
            <button
              type="button"
              disabled={props.offline}
              class="rounded-md px-1.5 py-0.5 text-xs font-medium text-indigo-600 hover:bg-indigo-50 disabled:opacity-50 dark:text-indigo-400 dark:hover:bg-indigo-950"
              onClick={() => {
                props.setDraft(props.tag?.description ?? '');
                props.setEditing(true);
              }}
            >
              {props.tag?.description ? 'Edit' : 'Add description'}
            </button>
            <OfflineNote />
          </Show>
        </div>
        <Show
          when={!props.editing}
          fallback={
            <div class="mt-1 flex flex-col gap-1.5">
              <textarea
                class="w-full rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-indigo-700 dark:focus:ring-indigo-900"
                rows={3}
                maxlength={500}
                disabled={props.offline}
                value={props.draft}
                onInput={(event) => props.setDraft(event.currentTarget.value)}
              />
              <div class="flex justify-end gap-2">
                <button
                  type="button"
                  class="rounded-lg px-2.5 py-1 text-xs font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onClick={() => props.setEditing(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={props.offline}
                  class="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  onClick={() => void props.save()}
                >
                  Save
                </button>
              </div>
            </div>
          }
        >
          <p class="mt-1 text-sm text-neutral-600 dark:text-neutral-300">
            {props.tag?.description || (
              <span class="text-neutral-400">
                What this tag means — scope, conventions, when to use it.
              </span>
            )}
          </p>
        </Show>
        <Show when={props.error}>
          <p class="mt-1 text-xs text-rose-600 dark:text-rose-400">{props.error}</p>
        </Show>
      </div>
    </PanelBoundary>
  );
}
