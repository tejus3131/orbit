// Who a card is for: their names, and the list to pick them from. Used by the
// open card and by the form for a new one.
import { For, Show } from 'solid-js';

import type { Member } from '../../lib/workspaces';
import { ChipRemove } from '../ui/ChipRemove';
import { EntityChip } from '../ui/EntityChip';
import { Picker } from '../ui/Picker';
import { AssigneeAvatar, useAssigneeName } from './AssigneeAvatar';

export function AssignPicker(props: {
  assignees: string[];
  members: Member[];
  canEdit: boolean;
  /** Names lead to their page, and have a hover card where one is listening. */
  links?: boolean;
  onChange: (assignees: string[]) => void;
  /** What taking somebody out is called: "Unassign", unless said otherwise. */
  removeWord?: string;
}) {
  const assigneeName = useAssigneeName();
  const without = (id: string) => props.assignees.filter((other) => other !== id);
  const toggle = (id: string) =>
    props.onChange(props.assignees.includes(id) ? without(id) : [...props.assignees, id]);
  return (
    <>
      <For each={props.assignees}>
        {(teamId) => {
          const member = () => props.members.find((m) => m.person_id === teamId);
          const name = () => assigneeName(teamId, props.members);
          return (
            <span
              class="inline-flex max-w-full"
              data-user-id={props.links ? member()?.user_id : undefined}
              data-team-id={props.links && !member() ? teamId : undefined}
            >
              <EntityChip
                entity={
                  member()
                    ? {
                        kind: 'person',
                        label: name(),
                        src: member()?.avatar_url ?? undefined,
                      }
                    : { kind: 'team', label: name() }
                }
                href={
                  props.links ? (member() ? `/u/${member()!.user_id}` : `/t/${teamId}`) : undefined
                }
              >
                <Show when={props.canEdit}>
                  <ChipRemove
                    label={`${props.removeWord ?? 'Unassign'} ${name()}`}
                    onRemove={() => props.onChange(without(teamId))}
                  />
                </Show>
              </EntityChip>
            </span>
          );
        }}
      </For>
      <Show
        when={props.canEdit}
        fallback={
          <Show when={props.assignees.length === 0}>
            <span class="text-orb-text-2">Nobody</span>
          </Show>
        }
      >
        <Picker
          label="Add people"
          compact={props.assignees.length > 0}
          placeholder="Find a person…"
          empty="Nobody with that name"
          options={props.members.map((member) => ({
            id: member.person_id,
            label: member.display_name ?? member.email ?? 'member',
            lead: () => <AssigneeAvatar teamId={member.person_id} members={props.members} />,
          }))}
          chosen={props.assignees}
          onToggle={toggle}
        />
      </Show>
    </>
  );
}
