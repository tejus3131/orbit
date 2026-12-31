// The page people get in a country Orbit is not open in (ADR-0044). It opens from
// anywhere; `?country=DE` shows how it reads there.
import { Title } from '@solidjs/meta';
import { useSearchParams } from '@solidjs/router';

import { PublicFooter } from '../components/PublicFooter';
import { buttonClass } from '../components/ui/Button';
import { PageMark } from '../components/ui/Feedback';
import { closedCountry, countryName } from '../lib/closed-country';
import { brand } from '../lib/brand';
import { accountPath, CONTACT } from '../lib/nav/addresses';
import { signInHref } from '../lib/next-path';

export default function Unavailable() {
  const [search] = useSearchParams<{ country?: string }>();
  const country = () => countryName(closedCountry() ?? search.country) ?? 'your country';
  return (
    <>
      <Title>
        Not available in {country()} - {brand.name}
      </Title>
      <main class="mx-auto flex min-h-[70vh] w-full max-w-xl flex-col items-center justify-center px-orb-4 py-16 text-center text-orb-text">
        <PageMark state="locked" size={88} />
        <h1 class="mt-orb-3 text-3xl font-semibold tracking-tight text-balance">
          {brand.name} isn’t available in {country()} yet
        </h1>
        <p class="mt-orb-3 text-base leading-relaxed text-orb-text-2">
          For now it is open in a few countries only, India, the United States and the United
          Kingdom among them. If you are travelling or use a VPN, it works again once you are back
          in one of them.
        </p>
        <a
          href={`mailto:${brand.contactEmail}?subject=${encodeURIComponent(`${brand.name} in ${country()}`)}`}
          class={[buttonClass('primary', 'lg'), 'mt-orb-5']}
        >
          Ask for {brand.name} in {country()}
        </a>
        <p class="mt-10 text-orb-md text-orb-text-3">
          Already have an account? You can still{' '}
          <a
            href={signInHref(accountPath('data'))}
            class="underline underline-offset-2 hover:text-orb-text"
          >
            export or delete your data
          </a>
          , and agents you connected keep working. Anything else:{' '}
          <a href={CONTACT} class="underline underline-offset-2 hover:text-orb-text">
            contact us
          </a>
          .
        </p>
      </main>
      <PublicFooter />
    </>
  );
}
