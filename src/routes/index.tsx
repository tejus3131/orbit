// `/`: the landing page, for everyone (ADR-0036). Its words make sense signed
// in or out, and its buttons point at the app; the header says which you are.
// The full page is the public site's work (#185).
import { useNavigate } from '@solidjs/router';
import { Loading, Show, createMemo, onSettled } from 'solid-js';

import { BoardPreview } from '../components/landing/BoardPreview';
import { LandingSections } from '../components/landing/LandingSections';
import { PublicFooter } from '../components/PublicFooter';
import { buttonClass } from '../components/ui/Button';
import { getMe } from '../lib/auth';
import { brand } from '../lib/brand';
import { landingJsonLd } from '../lib/json-ld';
import { AUTH, MCP_DOCS, OPEN } from '../lib/nav/addresses';
import { canGoBack } from '../lib/nav/history';
import { SeoHead } from '../lib/seo';

export default function Landing() {
  const navigate = useNavigate();
  const me = createMemo(() => getMe());
  // A copy installed before the app moved still opens here: an app window's
  // first page goes to the app.
  onSettled(() => {
    if (window.matchMedia?.('(display-mode: standalone)').matches && !canGoBack()) {
      navigate(OPEN, { replace: true });
    }
  });
  const primary = (href: string, label: string) => (
    <a href={href} class={buttonClass('primary', 'lg')}>
      {label}
    </a>
  );
  // Both calls to action, top and bottom. The signed-out one is also the wait,
  // so most visitors never see it change.
  const cta = () => (
    <div class="flex flex-wrap justify-center gap-orb-3">
      <Loading fallback={primary(AUTH, 'Sign in or create an account')}>
        <Show when={me()} fallback={primary(AUTH, 'Sign in or create an account')}>
          {primary(OPEN, `Open ${brand.name}`)}
        </Show>
      </Loading>
      <a href={MCP_DOCS} class={buttonClass('secondary', 'lg')}>
        Connect an agent
      </a>
    </div>
  );
  return (
    <>
      <main class="text-orb-text">
        <SeoHead
          title={`${brand.name} — ${brand.tagline}`}
          description={brand.description}
          path="/"
        />
        {/* A compile-time constant, not user input — the lint rule targets
          unsanitized data. */}
        {/* eslint-disable-next-line solid/no-innerhtml */}
        <script type="application/ld+json" innerHTML={landingJsonLd()} />
        <div class="mx-auto flex max-w-5xl flex-col items-center px-orb-4 pt-12 text-center sm:pt-20">
          <p class="text-orb-base font-medium text-orb-accent-text">{brand.tagline}</p>
          <h1 class="mt-orb-3 max-w-2xl text-3xl font-semibold tracking-tight text-balance sm:text-5xl">
            Work moves better when everyone shares the same context.
          </h1>
          <p class="mt-orb-4 mb-orb-6 max-w-xl text-orb-lg text-pretty text-orb-text-2">
            {brand.name} brings your team’s boards, conversations and AI agents together in one
            workspace, with permissions and activity built in.
          </p>
          {cta()}
          <div class="mt-12 w-full">
            <BoardPreview />
          </div>
        </div>
        <LandingSections />
        <section aria-label="Get started" class="px-orb-4 pb-16 text-center">
          <h2 class="mb-orb-4 text-orb-xl font-semibold tracking-tight">Put your work in orbit.</h2>
          {cta()}
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
