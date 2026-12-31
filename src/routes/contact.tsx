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
    text: `A question about using ${brand.name}, or something that does not work.`,
    action: 'Email support',
    subject: 'Support',
  },
  {
    title: 'Privacy requests',
    text: 'See, correct or delete your data, or ask how we handle it.',
    action: 'Email a privacy request',
    subject: 'Privacy request',
  },
  {
    title: 'Security reports',
    text: 'Found a weakness? Send us the details, and give us time to fix it before you make it public. We credit you if you like.',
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
            Write to us at{' '}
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
          How we handle your data is in the <a href={PRIVACY}>privacy policy</a>.
        </p>
      </ContentPage>
      <PublicFooter />
    </>
  );
}
