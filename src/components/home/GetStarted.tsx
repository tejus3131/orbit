// A workspace of one (journeys: Home, "brand new workspace"): the three
// things that make it useful.
import { For } from 'solid-js';

import { workspacePath } from '../../lib/nav/addresses';
import { Block, LIST, ROW } from './Block';

export function GetStarted(props: { workspaceId: string }) {
  const steps = () => [
    {
      title: 'Add a card',
      hint: 'Open a board and write down the first thing',
      href: workspacePath(props.workspaceId),
    },
    {
      title: 'Invite someone',
      hint: 'Work on the same boards',
      href: `${workspacePath(props.workspaceId)}/people`,
    },
    { title: 'Connect an agent', hint: 'Let an AI take cards with you', href: '/home/agents' },
  ];
  return (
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
  );
}
