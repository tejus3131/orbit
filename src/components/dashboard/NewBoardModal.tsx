// Extracted from the dashboard route (card #137): the new-board modal —
// a render-only panel (props in, events out). The draft signals
// (name, description, team target) stay in the route, beside the op
// that submits them; the team picker shows only for team admins
// creating in someone else's workspace.
import { For, Show } from 'solid-js';

import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input, Textarea } from '../ui/Input';
import { CONTROL } from '../ui/styles';

export function NewBoardModal(props: {
  /** Stays mounted while closed, so focus returns to what opened it. */
  open: boolean;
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
    <Dialog open={props.open} title="New board" onClose={() => props.onClose()}>
      <form
        class="flex flex-col gap-orb-3"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSubmit();
        }}
      >
        <Show when={props.showTeamPicker}>
          <Field label="Team (its members get access)">
            <select
              data-orb=""
              class={[CONTROL, 'h-(--orb-control-md) border-orb-line-2']}
              value={props.teamId()}
              onChange={(event) => props.onTeamId(event.currentTarget.value)}
            >
              <option value="">Just me — no team</option>
              <For each={props.myTeams()}>
                {(team) => <option value={team.id}>@{team.name}</option>}
              </For>
            </select>
          </Field>
        </Show>
        <Field label="Name">
          <Input
            maxlength="80"
            placeholder="Q4 launch, Bug triage…"
            value={props.name()}
            onInput={props.onName}
            autofocus
          />
        </Field>
        <Field label="Description" hint="Optional: what this board is for">
          <Textarea
            maxlength="4000"
            placeholder="Scope, goals, links…"
            value={props.description()}
            onInput={props.onDescription}
          />
        </Field>
        <div class="flex justify-end gap-orb-2">
          <Button variant="ghost" onClick={() => props.onClose()}>
            Cancel
          </Button>
          <Button type="submit" disabled={!props.name().trim()}>
            Create board
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
