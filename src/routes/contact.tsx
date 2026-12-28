// The contact page — a real reachable contact; every legal page links
// here (docs/research/brand-and-legal.md, the "must have" set). Three doors,
// one address: the subject says which.
import { For } from 'solid-js';

import { PublicFooter } from '../components/PublicFooter';
import { ContentPage } from '../components/public/ContentPage';
import { buttonClass } from '../components/ui/Button';
import { brand } from '../lib/brand';
import { PRIVACY } from '../lib/nav/addresses';
import { SeoHead } from '../lib/seo';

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
    <>
      <SeoHead
        title={`Contact — ${brand.name}`}
        description={`How to reach ${brand.name}: support, privacy requests, and security reports.`}
        path="/contact"
        image="/og/contact.png"
      />
      <ContentPage
        title="Contact"
        lead={
          <>
            Email is the fastest way to reach a human:{' '}
            <a
              href={`mailto:${brand.contactEmail}`}
              class="text-orb-accent-text underline underline-offset-2"
            >
              {brand.contactEmail}
            </a>
          </>
        }
      >
        <div class="grid gap-orb-4 lg:grid-cols-3">
          <For each={DOORS}>
            {(door) => (
              <section class="mt-0! flex flex-col items-start rounded-orb-lg border border-orb-line bg-orb-surface p-orb-5 text-base">
                <h2 class="m-0! text-xl!">{door.title}</h2>
                <p class="flex-1 text-orb-text-2">{door.text}</p>
                <a
                  href={`mailto:${brand.contactEmail}?subject=${encodeURIComponent(door.subject)}`}
                  class={[buttonClass('secondary', 'lg'), 'text-orb-text! no-underline!']}
                >
                  {door.action}
                </a>
              </section>
            )}
          </For>
        </div>
        <p>
          What you can do yourself is in the <a href={PRIVACY}>privacy policy</a>.
        </p>
      </ContentPage>
      <PublicFooter />
    </>
  );
}
