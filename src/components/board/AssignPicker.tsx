// Who a card is for: their pictures, and the list to pick them from. Used by
// the open card and by the form for a new one.
import { For, Show } from 'solid-js';

import type { Member } from '../../lib/workspaces';
import { Avatar } from '../Avatar';
import { AssigneeAvatar, useAssigneeName } from './AssigneeAvatar';
import { Icon } from '../ui/Icon';

export function AssignPicker(props: {
  assignees: string[];
  members: Member[];
  canEdit: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  onChange: (assignees: string[]) => void;
}) {
  const assigneeName = useAssigneeName();
  const without = (id: string) => props.assignees.filter((other) => other !== id);
  return (
    <>
      <span class="flex -space-x-1.5">
        <For each={props.assignees}>
          {(teamId) => (
            <Show
              when={props.canEdit}
              fallback={
                <span class="rounded-full ring-1 ring-white dark:ring-neutral-900">
                  <AssigneeAvatar teamId={teamId} members={props.members} />
                </span>
              }
            >
              <button
                type="button"
                title={`Unassign ${assigneeName(teamId, props.members)}`}
                class="rounded-full ring-1 ring-white transition hover:opacity-60 dark:ring-neutral-900"
                onClick={() => props.onChange(without(teamId))}
              >
                <AssigneeAvatar teamId={teamId} members={props.members} />
              </button>
            </Show>
          )}
        </For>
      </span>
      <Show when={props.canEdit}>
        <div data-assign-picker class="relative" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            class="rounded-full border border-dashed border-neutral-300 px-2 py-0.5 text-[11px] font-medium text-neutral-500 hover:border-orb-text-3 hover:text-orb-text dark:border-neutral-700"
            onClick={() => props.setOpen(!props.open)}
          >
            + Assign
          </button>
          <Show when={props.open}>
            <div class="absolute left-0 top-full z-30 mt-1 max-h-56 w-56 overflow-y-auto rounded-xl border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
              <For each={props.members}>
                {(member) => {
                  const assigned = () => props.assignees.includes(member.person_id);
                  return (
                    <button
                      type="button"
                      class={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${
                        assigned()
                          ? 'bg-orb-sel text-orb-text'
                          : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                      onClick={() =>
                        props.onChange(
                          assigned()
                            ? without(member.person_id)
                            : [...props.assignees, member.person_id],
                        )
                      }
                    >
                      <Avatar
                        src={member.avatar_url}
                        name={member.display_name}
                        email={member.email}
                        size="sm"
                      />
                      <span class="min-w-0 flex-1 truncate">
                        {member.display_name ?? member.email}
                      </span>
                      <Show when={assigned()}>
                        <Icon name="check" />
                      </Show>
                    </button>
                  );
                }}
              </For>
              <Show when={props.members.length === 0}>
                <p class="px-2 py-1.5 text-xs text-neutral-400">No members yet</p>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </>
  );
}
