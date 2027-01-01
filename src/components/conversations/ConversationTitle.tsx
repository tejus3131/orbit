// A conversation's name at the end of the trail in the top bar: who or what it
// is, and everything that can be done to it behind the name (ADR-0065).
import { For, Show } from 'solid-js';

import type { Conversation } from '../../lib/conversations/api';
import { conversationTitle } from '../../lib/conversations/store';
import { useOffline } from '../../lib/use-offline';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';
import { conversationItems, levelItems } from './actions';
import { ConversationMark } from './ConversationMark';

export function ConversationTitle(props: { of: Conversation }) {
  const offline = useOffline();
  const name = () => (
    <>
      <ConversationMark of={props.of} size={24} />
      <span class="truncate">
        <Show when={props.of.kind === 'dm'} fallback={props.of.name}>
          <For each={props.of.people ?? []} keyed={(person) => person.person_id}>
            {(person, at) => (
              <>
                <Show when={at() > 0}>, </Show>
                <span data-user-id={person().account_id ?? undefined}>{person().name}</span>
              </>
            )}
          </For>
        </Show>
      </span>
    </>
  );
  const items = () => {
    const [first, ...rest] = conversationItems(props.of);
    const levels = props.of.joined ? levelItems(props.of) : [];
    return [...levels, ...(first ? [{ ...first, apart: levels.length > 0 }, ...rest] : [])];
  };
  return (
    <>
      <h1 class="sr-only">{conversationTitle(props.of).replace(/^#/, '')}</h1>
      <div class="-ml-orb-1 flex min-w-0 text-orb-md font-medium text-orb-text" aria-current="page">
        <Show
          when={!offline()}
          fallback={<span class="flex min-w-0 items-center gap-orb-2">{name()}</span>}
        >
          <Menu
            variant="ghost"
            size="sm"
            label={`${conversationTitle(props.of)}: conversation actions`}
            button={
              <>
                {name()}
                <span class="text-orb-text-3">
                  <Icon name="caret-down" />
                </span>
              </>
            }
            title={props.of.joined ? 'Tell me about' : undefined}
            items={items()}
            note={props.of.topic || undefined}
          />
        </Show>
      </div>
      <Show when={props.of.topic}>
        <p
          class="hidden truncate text-orb-sm text-orb-text-2 min-[840px]:block"
          title={props.of.topic}
        >
          {props.of.topic}
        </p>
      </Show>
    </>
  );
}
