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
import { CREATE_ACCOUNT, MCP_DOCS, OPEN } from '../lib/nav/addresses';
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
      <Loading fallback={primary(CREATE_ACCOUNT, 'Create an account')}>
        <Show when={me()} fallback={primary(CREATE_ACCOUNT, 'Create an account')}>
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
        <div class="relative isolate overflow-hidden">
          <div aria-hidden="true" class="orb-sky" />
          <div class="mx-auto flex max-w-5xl flex-col items-center px-orb-4 pt-16 pb-16 text-center sm:pt-24 sm:pb-20">
            <p class="text-lg font-medium text-balance text-orb-accent-text">{brand.tagline}</p>
            <h1 class="mt-orb-4 max-w-4xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
              Work moves better when everyone shares the same context.
            </h1>
            <p class="mt-orb-5 mb-orb-6 max-w-2xl text-lg leading-relaxed text-pretty text-orb-text-2 sm:text-xl">
              {brand.name} brings your team’s boards, conversations and AI agents together in one
              workspace, with permissions and activity built in.
            </p>
            {cta()}
            <div class="mt-14 w-full sm:mt-20">
              <BoardPreview />
            </div>
          </div>
        </div>
        <LandingSections />
        <section
          aria-label="Get started"
          class="relative isolate overflow-hidden border-t border-orb-line px-orb-4 py-20 text-center sm:py-28"
        >
          <div aria-hidden="true" class="orb-sky" />
          <h2 class="text-3xl font-semibold tracking-tight sm:text-5xl">Put your work in orbit.</h2>
          <p class="mt-orb-4 mb-orb-6 text-lg text-orb-text-2">
            One place for your team, your boards and your agents.
          </p>
          {cta()}
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
