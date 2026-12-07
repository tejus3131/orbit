// Extracted from the tag route (card #137): the page's header — the tag
// chip title with its inline rename form, the workspace line, and the
// links out (the tags hub, the tagged-cards search). Render-only: props
// in, events out; the rename state lives in the route's edit hook.
import { Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import type { TagEntity } from '../../lib/entity-store';

export function TagHeader(props: {
  tag: TagEntity | null;
  workspaceName: string;
  workspaceId: string;
  isAdmin: boolean;
  offline: boolean;
  renaming: boolean;
  renameDraft: string;
  setRenameDraft: (value: string) => void;
  setRenaming: (value: boolean) => void;
  rename: () => void;
  renameError: string | null;
}) {
  // L5 rule 7 (card #118): the header sits in its own panel boundary.
  return (
    <PanelBoundary name="tag" route="tag">
      <>
        <div class="flex items-center justify-between">
          <div class="min-w-0">
            <Show
              when={props.tag}
              fallback={<h1 class="text-2xl font-semibold tracking-tight">Tag not found</h1>}
            >
              {(t) => (
                <Show
                  when={!props.renaming}
                  fallback={
                    <form
                      class="flex items-center gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void props.rename();
                      }}
                    >
                      <input
                        class="text-2xl font-semibold tracking-tight"
                        value={props.renameDraft}
                        maxlength={24}
                        autofocus
                        disabled={props.offline}
                        onInput={(event) => props.setRenameDraft(event.currentTarget.value)}
                      />
                      <button
                        type="submit"
                        disabled={props.offline}
                        class="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        class="text-xs font-medium text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300"
                        onClick={() => props.setRenaming(false)}
                      >
                        Cancel
                      </button>
                    </form>
                  }
                >
                  <h1 class="flex items-center gap-2 text-2xl font-semibold tracking-tight">
                    <span class="rounded-md bg-sky-100 px-2 py-0.5 text-xl font-semibold text-sky-700 dark:bg-sky-500/20 dark:text-sky-300">
                      #{t().name}
                    </span>
                    <Show when={props.isAdmin}>
                      <button
                        type="button"
                        title="Rename tag"
                        disabled={props.offline}
                        class="rounded-md px-1.5 py-0.5 text-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                        onClick={() => {
                          props.setRenameDraft(t().name);
                          props.setRenaming(true);
                        }}
                      >
                        ✎
                      </button>
                    </Show>
                  </h1>
                </Show>
              )}
            </Show>
            <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
              {props.workspaceName}
              <Show when={props.tag?.description}> · {props.tag?.description}</Show>
            </p>
          </div>
          <div class="flex flex-col items-end gap-1">
            <a
              href={`/w/${props.workspaceId}/tags`}
              class="text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              All tags →
            </a>
            <Show when={props.tag}>
              <a
                href={`/search?tag=${encodeURIComponent(props.tag?.name ?? '')}`}
                class="text-xs font-medium text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
              >
                Cards with this tag →
              </a>
            </Show>
          </div>
        </div>
        <Show when={props.renameError}>
          <p class="mt-1 text-xs text-rose-600 dark:text-rose-400">{props.renameError}</p>
        </Show>
      </>
    </PanelBoundary>
  );
}
