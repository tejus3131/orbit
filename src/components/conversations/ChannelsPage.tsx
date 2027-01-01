// The channels of a workspace: the ones you are in, the open ones you can join,
// and the archived ones.
import { Title } from '@solidjs/meta';
import { For, Show, createSignal } from 'solid-js';

import { brand } from '../../lib/brand';
import type { Conversation } from '../../lib/conversations/api';
import { openConversationDialog } from '../../lib/conversations/dialogs';
import { channelsOf, conversations, conversationsAnswered } from '../../lib/conversations/store';
import { conversationPath } from '../../lib/nav/addresses';
import { useOffline } from '../../lib/use-offline';
import { Page } from '../frame/Page';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { PageLoading } from '../ui/Feedback';
import { Input } from '../ui/Input';
import { Menu } from '../ui/Popover';
import { Icon } from '../ui/Icon';
import { SectionTitle } from '../ui/SectionTitle';
import { EmptyState } from '../ui/States';
import { FOCUS } from '../ui/styles';
import { Surface } from '../ui/Surface';
import { conversationItems, join } from './actions';
import { ConversationMark } from './ConversationMark';

export function ChannelsPage(props: { workspaceId: string }) {
  const offline = useOffline();
  const [text, setText] = createSignal('');
  const all = () => channelsOf(conversations() ?? [], props.workspaceId);
  const found = () => {
    const wanted = text().trim().toLowerCase().replace(/^#/, '');
    return all().filter((one) => `${one.name} ${one.topic}`.toLowerCase().includes(wanted));
  };
  const create = () => openConversationDialog({ kind: 'channel', workspaceId: props.workspaceId });
  const part = (title: string, rows: () => Conversation[]) => (
    <Show when={rows().length > 0}>
      <section class="mt-orb-5" aria-label={title}>
        <SectionTitle>{title}</SectionTitle>
        <Surface>
          <ul class="divide-y divide-orb-line">
            <For each={rows()} keyed={(one) => one.id}>
              {(one) => <ChannelRow of={one()} workspaceId={props.workspaceId} />}
            </For>
          </ul>
        </Surface>
      </section>
    </Show>
  );
  return (
    <Page>
      <Title>{`Channels - ${brand.name}`}</Title>
      <div class="flex flex-wrap items-center justify-between gap-orb-3">
        <h1 class="text-orb-xl font-semibold">Channels</h1>
        <Button disabled={offline()} onClick={create}>
          New channel
        </Button>
      </div>
      <OfflineNote />
      <Show
        when={conversations()}
        fallback={
          <Show when={offline() && !conversationsAnswered()} fallback={<PageLoading />}>
            <EmptyState icon="wifi-slash" title="Channels need a connection the first time" />
          </Show>
        }
      >
        <Show
          when={all().length > 0}
          fallback={
            <EmptyState
              icon="hash"
              title="No channels yet"
              body="A channel is a place to talk about one thing, for everybody here or only for some."
            />
          }
        >
          <div class="mt-orb-4">
            <Input
              type="search"
              aria-label="Find a channel"
              placeholder="Find a channel…"
              value={text()}
              onInput={setText}
            />
          </div>
          {part('You are in', () => found().filter((one) => one.joined && !one.archived))}
          {part('You can join', () => found().filter((one) => !one.joined && !one.archived))}
          {part('Archived', () => found().filter((one) => one.archived))}
          <Show when={found().length === 0}>
            <EmptyState icon="magnifying-glass" title="No channel with that name" />
          </Show>
        </Show>
      </Show>
    </Page>
  );
}

function ChannelRow(props: { of: Conversation; workspaceId: string }) {
  const offline = useOffline();
  return (
    <li class="flex items-center gap-orb-3 px-orb-4 py-orb-3">
      <span class="text-orb-text-2">
        <ConversationMark of={props.of} />
      </span>
      <div class="min-w-0 flex-1">
        <a
          href={conversationPath(props.of.id, props.workspaceId)}
          class={['block truncate text-orb-md font-medium hover:underline', FOCUS]}
        >
          {props.of.name}
        </a>
        <Show when={props.of.topic}>
          <p class="truncate text-orb-sm text-orb-text-2">{props.of.topic}</p>
        </Show>
      </div>
      <Show when={!offline()}>
        <Show when={!props.of.joined && !props.of.archived}>
          <Button variant="secondary" size="sm" onClick={() => void join(props.of)}>
            Join
          </Button>
        </Show>
        <Menu
          variant="ghost"
          size="sm"
          label={`Actions for #${props.of.name}`}
          button={<Icon name="dots-three" />}
          items={conversationItems(props.of)}
        />
      </Show>
    </li>
  );
}
