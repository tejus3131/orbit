// Extracted from the dashboard route (card #137): the new-board modal —
// a render-only panel (props in, events out). The draft signals
// (name, description, team target) stay in the route, beside the op
// that submits them; the team picker shows only for team admins
// creating in someone else's workspace.
import { For, Show } from 'solid-js';

export function NewBoardModal(props: {
  name: () => string;
  description: () => string;
  teamId: () => string;
  onName: (value: string) => void;
  onDescription: (value: string) => void;
  onTeamId: (value: string) => void;
  /** Teams this user admins (creation targets) — non-empty shows the picker. */
  myTeams: () => { id: string; name: string }[];
  /** Whether the team picker renders (a team admin, not owner/admin). */
  showTeamPicker: boolean;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <div
      class="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/40 p-4"
      onClick={() => props.onClose()}
    >
      <form
        class="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-800 dark:bg-neutral-900"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          props.onSubmit();
        }}
      >
        <h3 class="text-lg font-semibold">New board</h3>
        <Show when={props.showTeamPicker}>
          <label class="mt-4 block text-xs font-semibold uppercase tracking-wider text-neutral-400">
            Team (its members get access)
          </label>
          <select
            class="mt-1 w-full text-sm"
            value={props.teamId()}
            onChange={(event) => props.onTeamId(event.currentTarget.value)}
          >
            <option value="">Just me — no team</option>
            <For each={props.myTeams()}>
              {(team) => <option value={team.id}>@{team.name}</option>}
            </For>
          </select>
        </Show>
        <label class="mt-4 block text-xs font-semibold uppercase tracking-wider text-neutral-400">
          Name
        </label>
        <input
          class="mt-1 w-full"
          maxlength="80"
          placeholder="Q4 launch, Bug triage…"
          value={props.name()}
          onInput={(event) => props.onName(event.currentTarget.value)}
          autofocus
        />
        <label class="mt-3 block text-xs font-semibold uppercase tracking-wider text-neutral-400">
          Description{' '}
          <span class="font-normal normal-case">(optional — what this board is for)</span>
        </label>
        <textarea
          class="mt-1 w-full"
          rows={3}
          maxlength="4000"
          placeholder="Scope, goals, links…"
          value={props.description()}
          onInput={(event) => props.onDescription(event.currentTarget.value)}
        />
        <div class="mt-4 flex justify-end gap-2">
          <button
            type="button"
            class="rounded-lg px-3 py-1.5 text-sm font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            onClick={() => props.onClose()}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!props.name().trim()}
            class="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            Create board
          </button>
        </div>
      </form>
    </div>
  );
}
