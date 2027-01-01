// The dialogs about conversations: writing to people, a new channel, who is in
// a channel, and its name and topic.
import { useNavigate } from '@solidjs/router';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';

import { getMe } from '../../lib/auth';
import {
  changeChannel,
  createChannel,
  openDirect,
  readChannelPeople,
  setChannelPerson,
  type ChannelPerson,
  type Conversation,
} from '../../lib/conversations/api';
import { closeConversationDialog, type ConversationDialog } from '../../lib/conversations/dialogs';
import {
  conversationById,
  onConversationNews,
  refreshConversations,
} from '../../lib/conversations/store';
import { errorMessage } from '../../lib/error-message';
import { conversationPath } from '../../lib/nav/addresses';
import { track } from '../../lib/telemetry';
import { AssignPicker } from '../board/AssignPicker';
import { AssigneeAvatar } from '../board/AssigneeAvatar';
import { useBoards } from '../frame/boards-context';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Radio } from '../ui/Choice';
import { Dialog } from '../ui/Dialog';
import { Skeleton } from '../ui/Feedback';
import { Icon } from '../ui/Icon';
import { Field, Input } from '../ui/Input';
import { Picker } from '../ui/Picker';
import { Menu, type MenuItem } from '../ui/Popover';
import { Select } from '../ui/Select';
import { ErrorState } from '../ui/States';
import { change } from './actions';
import { useMyPerson } from './my-person';
import { createWorkspaceWords } from './workspace-words';

/** One thing at a time, and what went wrong with it. */
function createSubmit() {
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal<string | null>(null);
  return {
    busy,
    problem,
    run: async (does: () => Promise<void>, otherwise: string) => {
      if (busy()) return;
      setBusy(true);
      setProblem(null);
      try {
        await does();
      } catch (error) {
        setProblem(errorMessage(error, otherwise));
      } finally {
        setBusy(false);
      }
    },
  };
}

/** Goes on to the new conversation. The address first: closed, the dialog has
 *  nothing left to say where to. */
function useLeaveFor() {
  const navigate = useNavigate();
  return (href: string) => {
    navigate(href);
    closeConversationDialog();
  };
}

function Problem(props: { text: string | null }) {
  return (
    <Show when={props.text}>
      <p role="alert" class="text-orb-sm text-orb-danger">
        {props.text}
      </p>
    </Show>
  );
}

/** Everybody in the workspace but me. */
function useOthers(workspaceId: () => string) {
  const words = createWorkspaceWords(workspaceId);
  const me = createMemo(() => getMe());
  return () => words.members().filter((member) => member.person_id && member.user_id !== me()?.id);
}

function People(props: {
  label: string;
  hint?: string;
  workspaceId: string;
  chosen: string[];
  onChange: (people: string[]) => void;
}) {
  const others = useOthers(() => props.workspaceId);
  return (
    <div role="group" aria-label={props.label}>
      <p class="mb-1 text-orb-sm font-medium text-orb-text-2">{props.label}</p>
      <div class="flex flex-wrap items-center gap-orb-1">
        <AssignPicker
          assignees={props.chosen}
          members={others()}
          canEdit
          removeWord="Take out"
          onChange={props.onChange}
        />
      </div>
      <Show when={props.hint}>
        <p class="mt-1 text-orb-sm text-orb-text-2">{props.hint}</p>
      </Show>
    </div>
  );
}

function DirectDialog(props: { workspaceId: string; with: string[]; choose: boolean }) {
  const boards = useBoards();
  const all = () => boards()?.workspaces() ?? [];
  const [chosen, setChosen] = createSignal<string | null>(null);
  const workspaceId = () => chosen() ?? props.workspaceId;
  const leaveFor = useLeaveFor();
  const submit = createSubmit();
  const [people, setPeople] = createSignal(props.with);
  const same = () =>
    props.with.length > 0 &&
    people().length === props.with.length &&
    people().every((id) => props.with.includes(id));
  const open = () =>
    submit.run(async () => {
      const id = await openDirect(workspaceId(), people());
      track('conversation_opened', { kind: 'dm', how: 'new' });
      await refreshConversations();
      leaveFor(conversationPath(id, workspaceId()));
    }, 'Could not open the conversation. Try again.');
  return (
    <Dialog
      open
      title="New message"
      onClose={closeConversationDialog}
      actions={
        <>
          <Button variant="ghost" onClick={closeConversationDialog}>
            Cancel
          </Button>
          <Button
            busy={submit.busy()}
            disabled={people().length === 0 || people().length > 8 || same()}
            onClick={() => void open()}
          >
            Open conversation
          </Button>
        </>
      }
    >
      <div class="flex flex-col gap-orb-3">
        <Show when={props.choose && all().length > 1}>
          <Field label="Workspace">
            <Select
              value={workspaceId()}
              options={all().map(({ id, name }) => ({ value: id, label: name }))}
              onChange={(id) => {
                setPeople([]);
                setChosen(id);
              }}
            />
          </Field>
        </Show>
        <People
          label="To"
          workspaceId={workspaceId()}
          chosen={people()}
          onChange={setPeople}
          hint={
            people().length > 8
              ? 'A direct message is for up to 8 others. Make a channel for more.'
              : props.with.length > 0
                ? 'This starts a new conversation. What was said before stays with the people who were in it.'
                : 'The same people always share the same conversation.'
          }
        />
        <Problem text={submit.problem()} />
      </div>
    </Dialog>
  );
}

function ChannelDialog(props: { workspaceId: string }) {
  const leaveFor = useLeaveFor();
  const submit = createSubmit();
  const [name, setName] = createSignal('');
  const [topic, setTopic] = createSignal('');
  const [closed, setClosed] = createSignal(false);
  const [people, setPeople] = createSignal<string[]>([]);
  const create = () =>
    submit.run(async () => {
      const id = await createChannel(props.workspaceId, {
        name: name(),
        topic: topic(),
        private: closed(),
        people: people(),
      });
      track('conversation_opened', { kind: 'channel', how: 'new' });
      await refreshConversations();
      leaveFor(conversationPath(id, props.workspaceId));
    }, 'Could not create the channel. Try again.');
  return (
    <Dialog
      open
      size="md"
      title="New channel"
      onClose={closeConversationDialog}
      actions={
        <>
          <Button variant="ghost" onClick={closeConversationDialog}>
            Cancel
          </Button>
          <Button type="submit" form="new-channel" busy={submit.busy()} disabled={!name().trim()}>
            Create channel
          </Button>
        </>
      }
    >
      <form
        id="new-channel"
        class="flex flex-col gap-orb-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name().trim()) void create();
        }}
      >
        <Field label="Name">
          <Input value={name()} onInput={setName} maxlength={80} placeholder="design" autofocus />
        </Field>
        <div role="radiogroup" aria-label="Who can read it" class="flex flex-col gap-orb-1">
          <p class="text-orb-sm font-medium text-orb-text-2">Who can read it</p>
          <Radio
            name="who"
            label="Everybody in this workspace"
            checked={!closed()}
            onChange={() => setClosed(false)}
          />
          <Radio
            name="who"
            label="Only the people in it"
            checked={closed()}
            onChange={() => setClosed(true)}
          />
          <p class="text-orb-sm text-orb-text-2">
            {closed()
              ? 'Nobody else can see that it exists, also not the owner of the workspace.'
              : 'Anybody here can read it, and join to write.'}{' '}
            This cannot be changed later.
          </p>
        </div>
        <Field label="Topic (optional)">
          <Input value={topic()} onInput={setTopic} maxlength={250} />
        </Field>
        <People
          label="People"
          workspaceId={props.workspaceId}
          chosen={people()}
          onChange={setPeople}
        />
        <Problem text={submit.problem()} />
      </form>
    </Dialog>
  );
}

function DetailsDialog(props: { channel: Conversation }) {
  const submit = createSubmit();
  const [name, setName] = createSignal(props.channel.name);
  const [topic, setTopic] = createSignal(props.channel.topic);
  const save = () =>
    submit.run(async () => {
      await changeChannel(props.channel.id, { name: name(), topic: topic() });
      await refreshConversations().catch(() => {});
      closeConversationDialog();
    }, 'Could not save that. Try again.');
  return (
    <Dialog
      open
      title="Name and topic"
      onClose={closeConversationDialog}
      actions={
        <>
          <Button variant="ghost" onClick={closeConversationDialog}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="channel-details"
            busy={submit.busy()}
            disabled={!name().trim()}
          >
            Save
          </Button>
        </>
      }
    >
      <form
        id="channel-details"
        class="flex flex-col gap-orb-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name().trim()) void save();
        }}
      >
        <Field label="Name">
          <Input value={name()} onInput={setName} maxlength={80} autofocus />
        </Field>
        <Field label="Topic">
          <Input value={topic()} onInput={setTopic} maxlength={250} />
        </Field>
        <Problem text={submit.problem()} />
      </form>
    </Dialog>
  );
}

function PeopleDialog(props: { channel: Conversation }) {
  const [people, setPeople] = createSignal<ChannelPerson[] | null>(null);
  const [failed, setFailed] = createSignal(false);
  const others = useOthers(() => props.channel.workspace_id);
  const me = useMyPerson(() => props.channel.workspace_id);
  const read = () =>
    readChannelPeople(props.channel.id).then(
      (rows) => {
        setFailed(false);
        setPeople(rows);
      },
      () => setFailed(true),
    );
  createEffect(
    () => props.channel.id,
    (id) => {
      void read();
      return onConversationNews(id, (messageId) => {
        if (!messageId) void read();
      });
    },
  );
  const set = async (id: string, access: 'post' | 'manage' | null) => {
    await change(
      () => setChannelPerson(props.channel.id, id, access),
      'Could not change that. Try again.',
    );
    await read();
  };
  /** Whoever is in an open channel may bring others along. */
  const mayAdd = () =>
    !props.channel.archived &&
    (props.channel.manages || (props.channel.joined && !props.channel.private));
  const items = (person: ChannelPerson): MenuItem[] => [
    person.access === 'manage'
      ? { label: 'No longer a manager', onSelect: () => void set(person.person_id, 'post') }
      : { label: 'Make a manager', onSelect: () => void set(person.person_id, 'manage') },
    {
      label: 'Take out of the channel',
      danger: true,
      onSelect: () => void set(person.person_id, null),
    },
  ];
  const outside = () => {
    const inside = new Set((people() ?? []).map((person) => person.person_id));
    return others().filter((member) => !inside.has(member.person_id));
  };
  return (
    <Dialog open title={`People in #${props.channel.name}`} onClose={closeConversationDialog}>
      <div class="flex flex-col gap-orb-3">
        <Show when={mayAdd() && people()}>
          <div>
            <Picker
              label="Add people"
              placeholder="Find a person…"
              empty="Everybody with that name is in it"
              options={outside().map((member) => ({
                id: member.person_id,
                label: member.display_name ?? member.email ?? 'member',
                lead: () => <AssigneeAvatar teamId={member.person_id} members={others()} />,
              }))}
              chosen={[]}
              onToggle={(id) => void set(id, 'post')}
            />
          </div>
        </Show>
        <Show when={failed() && !people()}>
          <ErrorState
            title="Couldn't load the people"
            body="Try again in a moment."
            onRetry={() => void read()}
          />
        </Show>
        <Show
          when={people()}
          fallback={<Show when={!failed()}>{<Skeleton class="h-24 w-full" />}</Show>}
        >
          {(all) => (
            <ul class="divide-y divide-orb-line">
              <For each={all()} keyed={(person) => person.person_id}>
                {(person) => (
                  <li class="flex items-center gap-orb-3 py-orb-2">
                    <Avatar name={person().name} src={person().photo ?? undefined} size={32} />
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-orb-md font-medium">
                        {person().name}
                        <Show when={person().person_id === me()}>
                          <span class="ml-orb-2 text-orb-xs text-orb-text-3">You</span>
                        </Show>
                      </p>
                      <Show when={person().access === 'manage'}>
                        <p class="text-orb-sm text-orb-text-2">Manager</p>
                      </Show>
                    </div>
                    <Show when={props.channel.manages && !props.channel.archived}>
                      <Menu
                        variant="ghost"
                        size="sm"
                        label={`Actions for ${person().name}`}
                        button={<Icon name="dots-three" />}
                        items={items(person())}
                      />
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          )}
        </Show>
      </div>
    </Dialog>
  );
}

export default function Dialogs(props: { dialog: ConversationDialog }) {
  const channel = () => ('id' in props.dialog ? (conversationById(props.dialog.id) ?? null) : null);
  return (
    <>
      <Show when={props.dialog.kind === 'direct' && props.dialog} keyed>
        {(dialog) => (
          <DirectDialog
            workspaceId={dialog.workspaceId}
            with={dialog.with ?? []}
            choose={!!dialog.choose}
          />
        )}
      </Show>
      <Show when={props.dialog.kind === 'channel' && props.dialog} keyed>
        {(dialog) => <ChannelDialog workspaceId={dialog.workspaceId} />}
      </Show>
      <Show when={props.dialog.kind === 'details' && channel()}>
        {(one) => <DetailsDialog channel={one()} />}
      </Show>
      <Show when={props.dialog.kind === 'people' && channel()}>
        {(one) => <PeopleDialog channel={one()} />}
      </Show>
    </>
  );
}
