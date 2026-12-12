// A workspace of one with no card yet (journeys: Home, "brand new
// workspace"): the three things that make it useful.
import { For, Show } from 'solid-js';

import { hasCards } from '../../lib/activity';
import { boardPath, workspacePath } from '../../lib/nav/addresses';
import { Block, LIST, ROW, createBlockRead } from './Block';

export function GetStarted(props: { workspaceId: string; boardId: string | undefined }) {
  const cards = createBlockRead(() => props.workspaceId, hasCards);
  const steps = () => [
    {
      title: 'Add a card',
      hint: 'Write down the first thing to do',
      // No board yet: the first card starts with one.
      href: props.boardId
        ? boardPath(props.boardId, props.workspaceId)
        : `${workspacePath(props.workspaceId)}?new=board`,
    },
    {
      title: 'Invite someone',
      hint: 'Work on the same boards',
      href: `${workspacePath(props.workspaceId)}/people`,
    },
    { title: 'Connect an agent', hint: 'Let an AI take cards with you', href: '/home/agents' },
  ];
  return (
    <Show when={cards.data() === false}>
      <Block title="Get started">
        <ul class={LIST}>
          <For each={steps()}>
            {(step) => (
              <li>
                <a href={step.href} class={ROW}>
                  <span class="font-medium">{step.title}</span>
                  <span class="min-w-0 truncate text-orb-sm text-orb-text-3">{step.hint}</span>
                </a>
              </li>
            )}
          </For>
        </ul>
      </Block>
    </Show>
  );
}
