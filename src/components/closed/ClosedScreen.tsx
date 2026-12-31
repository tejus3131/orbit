// What every address shows where Orbit is not open: why, how to reach us, and
// for somebody signed in the way to take the data or the account away. It links
// to nothing that would not open from there.
import { Show, type ParentProps } from 'solid-js';

import { brand } from '../../lib/brand';
import { countryName } from '../../lib/closed-country';
import { Section } from '../profile/Section';
import { buttonClass } from '../ui/Button';
import { PageMark } from '../ui/Feedback';

/** `children` is what somebody signed in can do. */
export function ClosedScreen(
  props: ParentProps<{ country: string | null; signedIn: boolean; deletionAsked: boolean }>,
) {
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
        <Show when={props.deletionAsked && !props.signedIn}>
          <p role="status" class="rounded-orb-lg bg-orb-bg-1 p-orb-5 text-orb-md">
            Your account will be deleted in 30 days. To keep it, write to us before then, or sign in
            from a country where {brand.name} is open.
          </p>
        </Show>
        {props.children}
        <Section title="Contact us">
          <p class="mb-orb-3 text-orb-text-2">
            <Show
              when={props.signedIn}
              fallback={
                <>
                  Tell us you want {brand.name} in {country()}. If you have an account and want your
                  data or have it deleted, write from the email address of that account and we do it
                  for you.
                </>
              }
            >
              Tell us you want {brand.name} in {country()}, or ask about your data. If you can’t
              delete your account because you own a workspace with other people, we do it for you.
            </Show>
          </p>
          <div class="flex flex-wrap items-center gap-orb-3">
            <a
              href={`mailto:${brand.contactEmail}?subject=${encodeURIComponent(`${brand.name} in ${country()}`)}`}
              class={buttonClass('secondary')}
            >
              Send an email
            </a>
            <span class="text-orb-text-2">{brand.contactEmail}</span>
          </div>
        </Section>
      </div>
    </main>
  );
}
