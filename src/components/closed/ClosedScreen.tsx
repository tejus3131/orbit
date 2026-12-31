// What every address shows where Orbit is not open: why, how to reach us, and
// for somebody with an account the way to take the data or the account away.
// It links to nothing that would not open from there.
import type { ParentProps } from 'solid-js';

import { brand } from '../../lib/brand';
import { countryName } from '../../lib/closed-country';
import { AUTH } from '../../lib/nav/addresses';
import { Section } from '../profile/Section';
import { buttonClass } from '../ui/Button';
import { PageMark } from '../ui/Feedback';

/** For somebody who is not signed in. */
export function SignInOffer() {
  return (
    <Section title="Already have an account?">
      <p class="mb-orb-3 text-orb-text-2">Sign in to export your data or delete your account.</p>
      <a href={AUTH} class={buttonClass('secondary')}>
        Sign in
      </a>
    </Section>
  );
}

/** `children` is what the person can do with an account. */
export function ClosedScreen(props: ParentProps<{ country: string | null }>) {
  const country = () => countryName(props.country) ?? 'your country';
  return (
    <main class="mx-auto w-full max-w-xl px-orb-4 py-16 text-orb-text">
      <div class="flex flex-col items-center text-center">
        <PageMark state="locked" size={88} />
        <h1 class="mt-orb-3 text-3xl font-semibold tracking-tight text-balance">
          {brand.name} isn’t available in {country()} yet
        </h1>
        <p class="mt-orb-3 text-base leading-relaxed text-orb-text-2">
          If you are travelling or use a VPN, it works again once you are back in a country where it
          is open.
        </p>
      </div>
      <div class="mt-10 space-y-orb-4">
        {props.children}
        <Section title="Contact us">
          <p class="mb-orb-3 text-orb-text-2">
            Tell us you want {brand.name} in {country()}, or ask anything about your account and
            your data. If you can’t delete your account because you own a workspace with other
            people, write to us and we help: {brand.contactEmail}
          </p>
          <a
            href={`mailto:${brand.contactEmail}?subject=${encodeURIComponent(`${brand.name} in ${country()}`)}`}
            class={buttonClass('secondary')}
          >
            Send an email
          </a>
        </Section>
      </div>
    </main>
  );
}
