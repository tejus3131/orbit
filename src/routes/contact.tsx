// The contact page — a real reachable contact; every legal page links
// here (docs/research/brand-and-legal.md, the "must have" set). Three doors,
// one address: the subject says which.
import { For } from 'solid-js';

import { LegalPage } from '../components/legal/LegalPage';
import { buttonClass } from '../components/ui/Button';
import { brand } from '../lib/brand';
import { PRIVACY } from '../lib/nav/addresses';

const DOORS = [
  {
    title: 'Support',
    text: 'Anything about using the app: workspaces, boards, the MCP integration, or a bug you found.',
    action: 'Email support',
    subject: 'Support',
  },
  {
    title: 'Privacy requests',
    text: 'Access, correction, deletion beyond the self-service flows, or a question about your data.',
    action: 'Email a privacy request',
    subject: 'Privacy request',
  },
  {
    title: 'Security reports',
    text: "Found a security issue? Send the details and give us a reasonable window to fix it before you disclose it. We'll credit you if you'd like.",
    action: 'Report a security issue',
    subject: 'Security report',
  },
];

export default function Contact() {
  return (
    <LegalPage
      title={`Contact — ${brand.name}`}
      description={`How to reach ${brand.name}: support, privacy requests, and security reports.`}
      path="/contact"
      updated="December 13, 2026"
    >
      <p>
        {brand.name} is maintained by {brand.legalName}. Email is the fastest way to reach a human:{' '}
        <a href={`mailto:${brand.contactEmail}`}>{brand.contactEmail}</a>. What you can do yourself
        is in the <a href={PRIVACY}>privacy policy</a>.
      </p>
      <For each={DOORS}>
        {(door) => (
          <section class="rounded-orb-md border border-orb-line bg-orb-surface p-orb-4 shadow-orb-1">
            <h2 class="text-orb-lg font-semibold text-orb-text">{door.title}</h2>
            <p class="mt-orb-1">{door.text}</p>
            <p class="mt-orb-3">
              <a
                href={`mailto:${brand.contactEmail}?subject=${encodeURIComponent(door.subject)}`}
                class={[buttonClass('secondary', 'md'), 'text-orb-text! no-underline!']}
              >
                {door.action}
              </a>
            </p>
          </section>
        )}
      </For>
    </LegalPage>
  );
}
