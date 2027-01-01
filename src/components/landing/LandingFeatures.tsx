// What Orbit does, in three parts with a picture each: on the landing page, and
// without the links where Orbit is not open. Every claim here is a shipped
// feature (brand guidelines: claim discipline); check before adding one.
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
      'Comment on a card, chat on the board, or write to one person or a channel.',
      'Add pictures, PDFs and videos, and open them right there.',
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

export const HEADING = 'text-3xl font-semibold tracking-tight text-balance sm:text-4xl';

export function LandingFeatures(props: { links: boolean }) {
  return (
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
                {props.links && feature.link && (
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
  );
}
