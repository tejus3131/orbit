// The landing page below the hero. Every claim here is a shipped feature
// (brand guidelines: claim discipline); check before adding one.
import type { JSX } from '@solidjs/web';
import { For } from 'solid-js';

import { MCP_DOCS } from '../../lib/nav/addresses';
import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';
import { AccessPicture, AgentPicture, TalkPicture } from './FeaturePictures';

const FEATURES: {
  id: string;
  title: string;
  text: string;
  points: string[];
  picture: () => JSX.Element;
  link?: { href: string; label: string };
}[] = [
  {
    id: 'talk',
    title: 'Talk where the work is',
    text: 'No more hunting through chats for the decision. It is on the card.',
    points: [
      'Comment on a card, or chat with everyone on the board.',
      'Mention a person or a team, and it reaches them.',
      'Changes show for everyone looking, without a refresh.',
    ],
    picture: TalkPicture,
  },
  {
    id: 'agents',
    title: 'Agents in the same room',
    text: 'Your agent works on the same cards you do. When it needs you, it asks.',
    points: [
      'It picks up a card, moves it along and says where it stands.',
      'It asks a question with choices, and you answer with one click.',
      'Works with any agent that speaks the Model Context Protocol (MCP).',
    ],
    picture: AgentPicture,
    link: { href: MCP_DOCS, label: 'Connect an agent' },
  },
  {
    id: 'control',
    title: 'You stay in control',
    text: 'An agent acts as you, and can never see or change more than you can.',
    points: [
      'Pick, per workspace, what it may read, create, update or delete.',
      'History, comments and chat show what was done via an agent.',
      'Stop a connection at any time.',
    ],
    picture: AccessPicture,
    link: { href: `${MCP_DOCS}#permissions`, label: 'Read how agent access works' },
  },
];

const STEPS = [
  { title: 'Sign in', text: 'With Google, GitHub, an email link or a passkey. No new password.' },
  { title: 'Make a board', text: 'Add lists and cards, and invite the people you work with.' },
  {
    title: 'Connect your agent',
    text: 'Paste one address into your agent and choose what it may do.',
  },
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
    a: 'Only people in your workspace who have access, and the agents those people connect.',
  },
  {
    q: 'Does it work offline?',
    a: 'Screens you have opened stay readable when the network drops. Changes need a connection.',
  },
  {
    q: 'Is it open source?',
    a: 'No. The code is public and source-available under a noncommercial licence.',
  },
];

const HEADING = 'text-3xl font-semibold tracking-tight text-balance sm:text-4xl';

export function LandingSections() {
  return (
    <>
      <div class="border-t border-orb-line">
        <div class="mx-auto flex max-w-5xl flex-col gap-20 px-orb-4 py-20 sm:gap-28 sm:py-28">
          <For each={FEATURES}>
            {(feature, i) => (
              <section
                aria-labelledby={feature.id}
                class="grid items-center gap-orb-6 md:grid-cols-2 md:gap-16"
              >
                <div class={{ 'md:order-2': i() % 2 === 1 }}>
                  <h2 id={feature.id} class={HEADING}>
                    {feature.title}
                  </h2>
                  <p class="mt-orb-4 text-lg leading-relaxed text-orb-text-2">{feature.text}</p>
                  <ul class="mt-orb-5 flex flex-col gap-orb-3 text-base">
                    <For each={feature.points}>
                      {(point) => (
                        <li class="flex gap-orb-3">
                          <span class="mt-0.5 text-orb-accent-text">
                            <Icon name="check-circle" size={20} />
                          </span>
                          {point}
                        </li>
                      )}
                    </For>
                  </ul>
                  {feature.link && (
                    <p class="mt-orb-5">
                      <a
                        href={feature.link.href}
                        class={`inline-flex min-h-11 items-center rounded-orb-xs text-base font-medium text-orb-accent-text underline underline-offset-4 ${FOCUS}`}
                      >
                        {feature.link.label}
                      </a>
                    </p>
                  )}
                </div>
                {feature.picture()}
              </section>
            )}
          </For>
        </div>
      </div>

      <section aria-labelledby="start" class="border-t border-orb-line bg-orb-bg-1">
        <div class="mx-auto max-w-5xl px-orb-4 py-20">
          <h2 id="start" class={HEADING}>
            Start in minutes
          </h2>
          <ol class="mt-10 grid gap-orb-6 md:grid-cols-3">
            <For each={STEPS}>
              {(step, i) => (
                <li>
                  <span
                    aria-hidden="true"
                    class="flex size-10 items-center justify-center rounded-orb-full bg-orb-accent text-lg font-semibold text-orb-on-accent"
                  >
                    {i() + 1}
                  </span>
                  <h3 class="mt-orb-4 text-xl font-semibold tracking-tight">{step.title}</h3>
                  <p class="mt-orb-2 text-base leading-relaxed text-orb-text-2">{step.text}</p>
                </li>
              )}
            </For>
          </ol>
        </div>
      </section>

      <section aria-labelledby="questions" class="border-t border-orb-line">
        <div class="mx-auto max-w-3xl px-orb-4 py-20">
          <h2 id="questions" class={HEADING}>
            Questions
          </h2>
          <div class="mt-orb-6 divide-y divide-orb-line border-y border-orb-line">
            <For each={QUESTIONS}>
              {(item) => (
                <details class="group">
                  <summary
                    class={`flex min-h-16 cursor-pointer list-none items-center justify-between gap-orb-4 py-orb-3 text-lg font-medium [&::-webkit-details-marker]:hidden ${FOCUS}`}
                  >
                    {item.q}
                    <span class="text-orb-text-3 transition-transform group-open:rotate-90">
                      <Icon name="caret-right" />
                    </span>
                  </summary>
                  <p class="pb-orb-5 text-base leading-relaxed text-orb-text-2">{item.a}</p>
                </details>
              )}
            </For>
          </div>
        </div>
      </section>
    </>
  );
}
