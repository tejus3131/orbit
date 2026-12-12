// The landing page below the hero. Every claim here is a shipped feature
// (brand guidelines: claim discipline); check before adding one.
import { For } from 'solid-js';

import { MCP_DOCS } from '../../lib/nav/addresses';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-paths';
import { FOCUS } from '../ui/styles';

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  {
    icon: 'kanban',
    title: 'Boards that stay in step',
    text: 'Lists and cards, assignees and tags. Changes show for everyone looking, without a refresh.',
  },
  {
    icon: 'chat-circle',
    title: 'Talk where the work is',
    text: 'Comment on a card or chat on the board. Mentions reach people in notifications.',
  },
  {
    icon: 'robot',
    title: 'Agents in the same room',
    text: 'Connect an agent over the Model Context Protocol (MCP) and it works on the same cards you do.',
  },
  {
    icon: 'wifi-slash',
    title: 'Readable offline',
    text: 'Screens you have opened stay readable when the network drops.',
  },
];

const STEPS = [
  { title: 'Sign in', text: 'By email link or passkey. No password to remember.' },
  { title: 'Make a board', text: 'Add lists and cards, and invite the people you work with.' },
  {
    title: 'Connect your agent',
    text: 'Paste one address into your agent and choose what it may do.',
  },
];

const CONTROL = [
  'An agent acts as you: it can never see or change more than you can.',
  'You pick, per workspace, what each connection may read, create, update or delete.',
  'What an agent does is marked as done via an agent.',
  'Revoke a connection at any time.',
];

const QUESTIONS = [
  {
    q: 'What does it cost?',
    a: 'Nothing today. Orbit is free to use, with no uptime guarantee. The terms have the details.',
  },
  {
    q: 'Which agents work with it?',
    a: 'Any client that speaks MCP over streamable HTTP. The docs show the setup.',
  },
  {
    q: 'Who can see my boards?',
    a: 'Only the people in your workspace who have access, and agents you connect yourself.',
  },
  {
    q: 'Is it open source?',
    a: 'No. The code is public and source-available under a noncommercial licence.',
  },
];

export function LandingSections() {
  return (
    <div class="mx-auto flex max-w-4xl flex-col gap-16 px-orb-4 py-16">
      <section aria-labelledby="what">
        <h2 id="what" class="text-orb-xl font-semibold tracking-tight">
          One place for the work
        </h2>
        <ul class="mt-orb-5 grid gap-orb-5 sm:grid-cols-2">
          <For each={FEATURES}>
            {(feature) => (
              <li class="flex gap-orb-3">
                <span class="mt-0.5 text-orb-accent-text">
                  <Icon name={feature.icon} size={20} />
                </span>
                <div>
                  <h3 class="text-orb-lg font-medium">{feature.title}</h3>
                  <p class="mt-1 text-orb-base text-orb-text-2">{feature.text}</p>
                </div>
              </li>
            )}
          </For>
        </ul>
      </section>

      <section aria-labelledby="start">
        <h2 id="start" class="text-orb-xl font-semibold tracking-tight">
          Start in minutes
        </h2>
        <ol class="mt-orb-5 grid gap-orb-4 sm:grid-cols-3">
          <For each={STEPS}>
            {(step, i) => (
              <li class="rounded-orb-md bg-orb-bg-1 p-orb-4">
                <p class="text-orb-sm font-semibold text-orb-text-3">Step {i() + 1}</p>
                <h3 class="mt-orb-1 text-orb-lg font-medium">{step.title}</h3>
                <p class="mt-1 text-orb-base text-orb-text-2">{step.text}</p>
              </li>
            )}
          </For>
        </ol>
      </section>

      <section aria-labelledby="control">
        <h2 id="control" class="text-orb-xl font-semibold tracking-tight">
          You stay in control
        </h2>
        <ul class="mt-orb-4 flex flex-col gap-orb-2 text-orb-base">
          <For each={CONTROL}>
            {(line) => (
              <li class="flex gap-orb-2">
                <span class="mt-0.5 text-orb-accent-text">
                  <Icon name="check-circle" />
                </span>
                {line}
              </li>
            )}
          </For>
        </ul>
        <p class="mt-orb-4 text-orb-base">
          <a href={MCP_DOCS} class={`underline underline-offset-2 ${FOCUS}`}>
            Read how agent access works
          </a>
        </p>
      </section>

      <section aria-labelledby="questions">
        <h2 id="questions" class="text-orb-xl font-semibold tracking-tight">
          Questions
        </h2>
        <div class="mt-orb-4 divide-y divide-orb-line border-y border-orb-line">
          <For each={QUESTIONS}>
            {(item) => (
              <details>
                <summary
                  class={`flex min-h-11 cursor-pointer items-center py-orb-2 text-orb-lg font-medium ${FOCUS}`}
                >
                  {item.q}
                </summary>
                <p class="pb-orb-3 text-orb-base text-orb-text-2">{item.a}</p>
              </details>
            )}
          </For>
        </div>
      </section>
    </div>
  );
}
