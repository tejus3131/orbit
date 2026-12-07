// Extracted from the team route (card #137): the page header — the @name
// with inline rename, the description with inline editing, and the
// ← Members link. Render-only: the rename/description drafts and the
// save ops stay with the route (props in, events out).
import { Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { useOffline } from '../../lib/use-offline';

export function TeamHeader(props: {
  workspaceId: string;
  /** The displayed name — the team's, or a decommissioned team's. */
  name: string | undefined;
  description: string | undefined;
  /** Rename/description controls need manage rights on a live team. */
  canEdit: boolean;
  renaming: boolean;
  nameDraft: string;
  describing: boolean;
  descriptionDraft: string;
  onStartRename: () => void;
  onNameInput: (value: string) => void;
  onSaveName: () => void;
  onStartDescribe: () => void;
  onDescriptionInput: (value: string) => void;
  onSaveDescription: () => void;
}) {
  // Offline the inline editors say why, disabled (the ops are direct
  // server calls, no outbox).
  const offline = useOffline();
  // L5 rule 7 (card #118): the header sits in its own panel boundary —
  // a render failure here collapses the header, never the page.
  return (
    <PanelBoundary name="team" route="team">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <Show
            when={!props.renaming}
            fallback={
              <form
                class="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  props.onSaveName();
                }}
              >
                <input
                  class="text-2xl font-semibold tracking-tight"
                  value={props.nameDraft}
                  disabled={offline()}
                  onInput={(event) => props.onNameInput(event.currentTarget.value)}
                  autofocus
                />
                <button
                  type="submit"
                  disabled={offline()}
                  class="text-xs font-semibold text-indigo-600 disabled:opacity-50 dark:text-indigo-400"
                >
                  Save
                </button>
              </form>
            }
          >
            <h1 class="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              @{props.name}
              <Show when={props.canEdit}>
                <button
                  type="button"
                  title="Rename team"
                  disabled={offline()}
                  class="rounded-md px-1.5 py-0.5 text-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                  onClick={() => props.onStartRename()}
                >
                  ✎
                </button>
              </Show>
            </h1>
          </Show>
          <Show
            when={!props.describing}
            fallback={
              <form
                class="mt-2 flex items-start gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  props.onSaveDescription();
                }}
              >
                <textarea
                  class="mt-0 w-full max-w-md text-sm"
                  rows={2}
                  value={props.descriptionDraft}
                  disabled={offline()}
                  onInput={(event) => props.onDescriptionInput(event.currentTarget.value)}
                />
                <button
                  type="submit"
                  disabled={offline()}
                  class="shrink-0 text-xs font-semibold text-indigo-600 disabled:opacity-50 dark:text-indigo-400"
                >
                  Save
                </button>
              </form>
            }
          >
            <p class="mt-1 flex items-center gap-2 text-sm text-neutral-500 dark:text-neutral-400">
              {props.description || 'No description yet.'}
              <Show when={props.canEdit}>
                <button
                  type="button"
                  title="Edit description"
                  disabled={offline()}
                  class="text-xs text-neutral-400 hover:text-indigo-600 disabled:opacity-50 dark:hover:text-indigo-400"
                  onClick={() => props.onStartDescribe()}
                >
                  ✎
                </button>
              </Show>
            </p>
          </Show>
        </div>
        <a
          href={`/w/${props.workspaceId}/members`}
          class="shrink-0 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          ← Members
        </a>
      </div>
    </PanelBoundary>
  );
}
