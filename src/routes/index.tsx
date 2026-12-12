// `/`: the landing page, for everyone (ADR-0036). Its words make sense signed
// in or out, and its buttons point at the app; the header says which you are.
// The full page is the public site's work (#185).
import { useNavigate } from '@solidjs/router';
import { Loading, Show, createMemo, onSettled } from 'solid-js';

import { PublicFooter } from '../components/PublicFooter';
import { getMe } from '../lib/auth';
import { brand } from '../lib/brand';
import { landingJsonLd } from '../lib/json-ld';
import { AUTH, OPEN } from '../lib/nav/addresses';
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
  return (
    <>
      <main class="mx-auto max-w-2xl px-4 py-20 text-center">
        <SeoHead title={brand.name} description={brand.tagline} path="/" />
        {/* A compile-time constant, not user input — the lint rule targets
          unsanitized data. */}
        {/* eslint-disable-next-line solid/no-innerhtml */}
        <script type="application/ld+json" innerHTML={landingJsonLd()} />
        <h1 class="text-4xl font-semibold tracking-tight">{brand.name}</h1>
        <p class="mt-3 text-lg text-neutral-500 dark:text-neutral-400">{brand.tagline}</p>
        <p class="mt-2 text-sm text-neutral-500 dark:text-neutral-400">{brand.description}</p>
        <div class="mt-8 flex flex-wrap justify-center gap-3">
          <Loading fallback={<span />}>
            <Show
              when={me()}
              fallback={
                <a
                  href={AUTH}
                  class="rounded-lg bg-orb-accent px-5 py-2.5 text-sm font-semibold text-orb-on-accent hover:bg-orb-accent-hover"
                >
                  Sign in or create an account
                </a>
              }
            >
              <a
                href={OPEN}
                class="rounded-lg bg-orb-accent px-5 py-2.5 text-sm font-semibold text-orb-on-accent hover:bg-orb-accent-hover"
              >
                Open {brand.name}
              </a>
            </Show>
          </Loading>
          <a
            href="/docs/mcp"
            class="rounded-lg border border-orb-line-2 px-5 py-2.5 text-sm font-medium text-orb-text"
          >
            Connect an agent
          </a>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
