// The landing page below the hero. Every claim here is a shipped feature
// (brand guidelines: claim discipline); check before adding one.
import { For } from 'solid-js';

import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';
import { HEADING, LandingFeatures } from './LandingFeatures';

const STEPS = [
  { title: 'Sign in', text: 'Use Google, GitHub, an email link or a passkey.' },
  { title: 'Make a board', text: 'Add lists and cards, and invite the people you work with.' },
  {
    title: 'Connect your agent',
    text: 'Paste one address into your agent and choose what it may do.',
  },
];

const QUESTIONS = [
  {
    q: 'What does it cost?',
    a: 'Nothing. Orbit is free to use.',
  },
  {
    q: 'Which agents work with it?',
    a: 'Any app that supports MCP, such as Claude Code, Cursor, VS Code and ChatGPT. The docs show how to connect each one.',
  },
  {
    q: 'Who can see my boards?',
    a: 'Only people in your workspace who have access, and the agents those people connect.',
  },
  {
    q: 'Does it work offline?',
    a: 'You can still read what you opened before. To change something, you need to be online.',
  },
  {
    q: 'Can I see the code?',
    a: 'Yes. All of it is on GitHub, and you may use it for anything that is not commercial.',
  },
];

export function LandingSections() {
  return (
    <>
      <LandingFeatures links />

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
