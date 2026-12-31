// The front page for a visitor where Orbit is not open: what it is, a button to
// say they want it, and how to reach us (ADR-0049). It links to nothing of Orbit,
// because none of it opens there; GitHub and email do.
import { Show } from 'solid-js';

import { art, brand } from '../../lib/brand';
import { countryName } from '../../lib/closed-country';
import { BoardPreview } from '../landing/BoardPreview';
import { LandingFeatures } from '../landing/LandingFeatures';
import { buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';

const LINK = 'underline underline-offset-4 hover:text-orb-text';

export function ClosedLanding(props: {
  country: string | null;
  /** They pressed the button. */
  counted: boolean;
  deletionAsked: boolean;
}) {
  const country = () => countryName(props.country) ?? 'your country';
  const mail = () =>
    `mailto:${brand.contactEmail}?subject=${encodeURIComponent(`${brand.name} in ${country()}`)}`;
  // Twice on the page. A plain form: it works before the page's script does.
  const wish = () => (
    <Show
      when={!props.counted}
      fallback={
        <p
          role="status"
          class="flex min-h-11 items-center justify-center gap-orb-2 text-lg font-medium"
        >
          <span class="text-orb-accent-text">
            <Icon name="check-circle" size={20} />
          </span>
          Thank you, you are counted.
        </p>
      }
    >
      <form method="post" action="/api/interest">
        <button type="submit" class={buttonClass('primary', 'lg')}>
          I’d like {brand.name} in {country()}
        </button>
      </form>
    </Show>
  );
  return (
    <>
      <main class="text-orb-text">
        <div class="relative isolate overflow-hidden">
          <div aria-hidden="true" class="orb-sky" />
          <div class="mx-auto flex max-w-5xl flex-col items-center px-orb-4 pt-12 pb-16 text-center sm:pt-16 sm:pb-20">
            <p class="flex items-center gap-orb-3 text-xl font-semibold tracking-tight">
              <img src={art('/icons/icon-192.png')} alt="" width="40" height="40" />
              {brand.name}
            </p>
            <Show when={props.deletionAsked}>
              <p
                role="status"
                class="mt-orb-6 max-w-xl rounded-orb-lg border border-orb-line bg-orb-surface p-orb-4 text-base"
              >
                Your account will be deleted in 30 days. To keep it, write to {brand.contactEmail}{' '}
                before then, or sign in from a country where {brand.name} is open.
              </p>
            </Show>
            <p class="mt-10 text-lg font-medium text-balance text-orb-accent-text">
              {brand.tagline}
            </p>
            <h1 class="mt-orb-4 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
              {brand.name} isn’t available in {country()} yet
            </h1>
            <p class="mt-orb-5 mb-orb-6 max-w-2xl text-lg leading-relaxed text-pretty text-orb-text-2 sm:text-xl">
              It brings your team’s boards, conversations and AI agents together in one place. Tell
              us you want it, so we know where to open next.
            </p>
            <div class="flex flex-wrap items-center justify-center gap-orb-3">
              {wish()}
              <a href={brand.social[0]} class={buttonClass('secondary', 'lg')}>
                See it on GitHub
              </a>
            </div>
            <div class="mt-14 w-full sm:mt-20">
              <BoardPreview />
            </div>
          </div>
        </div>
        <LandingFeatures links={false} />
        <section
          aria-labelledby="wish"
          class="relative isolate flex flex-col items-center overflow-hidden border-t border-orb-line px-orb-4 py-20 text-center sm:py-28"
        >
          <div aria-hidden="true" class="orb-sky" />
          <h2 id="wish" class="text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
            Want {brand.name} in {country()}?
          </h2>
          <p class="mt-orb-4 mb-orb-6 max-w-xl text-lg text-pretty text-orb-text-2">
            One click adds to the count for {country()}. We don’t store who you are. If you would
            like an answer,{' '}
            <a href={mail()} class={LINK}>
              write to us
            </a>
            .
          </p>
          {wish()}
        </section>
      </main>
      <footer class="border-t border-orb-line bg-orb-bg-1 text-base text-orb-text-2">
        <div class="mx-auto max-w-3xl px-orb-4 py-10 text-center leading-relaxed text-pretty">
          <p>
            <strong class="font-semibold text-orb-text">Travelling, or using a VPN?</strong>{' '}
            {brand.name} works again once you are back in a country where it is open.
          </p>
          <p class="mt-orb-3">
            <strong class="font-semibold text-orb-text">Already have an account?</strong> To get
            your data or have it deleted, write to{' '}
            <a href={`mailto:${brand.contactEmail}`} class={LINK}>
              {brand.contactEmail}
            </a>{' '}
            from the address of that account.
          </p>
        </div>
      </footer>
    </>
  );
}
