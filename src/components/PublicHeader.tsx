// The header of public pages (no panes, ADR-0036): the way home to `/`, the
// public pages worth a click, and one button that says whether you are in.
import { Loading, Show, onSettled } from 'solid-js';

import type { MeProfile } from '../lib/auth';
import { appName, art } from '../lib/brand';
import { AUTH, BLOG, MCP_DOCS, OPEN } from '../lib/nav/addresses';
import { buttonClass } from './ui/Button';
import { FOCUS } from './ui/styles';

export function PublicHeader(props: { me: () => MeProfile | null }) {
  let logo!: HTMLImageElement;
  // It turns while the next page is on its way. Fetched after the page is up:
  // this header is part of every first load.
  onSettled(() => {
    let stop: (() => void) | undefined;
    void import('../lib/leaving')
      .then((m) => (stop = m.watchLeaving((on) => logo.classList.toggle('orb-lap', on))))
      .catch(() => undefined);
    return () => stop?.();
  });
  const signIn = () => (
    <a href={AUTH} class={buttonClass('secondary', 'md')}>
      Sign in
    </a>
  );
  return (
    <header class="sticky top-0 z-40 border-b border-orb-line bg-orb-bg">
      <nav aria-label="Site" class="mx-auto flex h-14 max-w-5xl items-center gap-orb-2 px-orb-4">
        <a href="/" class={`flex min-h-11 items-center gap-orb-2 rounded-orb-sm ${FOCUS}`}>
          <img src={art('/icons/icon-192.png')} alt="" width="24" height="24" ref={logo} />
          <span class="text-orb-lg font-semibold tracking-tight text-orb-text">{appName}</span>
        </a>
        <span class="flex-1" />
        <a href={BLOG} class={[buttonClass('ghost', 'md'), 'max-sm:hidden']}>
          Blog
        </a>
        <a href={MCP_DOCS} class={buttonClass('ghost', 'md')}>
          Docs
        </a>
        {/* The wait holds the button's place but shows nothing: the offline shell
          is saved with it, for people who are signed in too. */}
        <Loading
          fallback={<span class={[buttonClass('secondary', 'md'), 'invisible']}>Sign in</span>}
        >
          <Show when={props.me()} fallback={signIn()}>
            <a href={OPEN} class={buttonClass('primary', 'md')}>
              Open {appName}
            </a>
          </Show>
        </Loading>
      </nav>
    </header>
  );
}
