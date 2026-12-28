// The legal pages' shared shell: the prose layout, the "last changed" line, a
// contents list and the contact footer every policy page carries. Content
// lives in the route files; this only owns the frame.
import { For } from 'solid-js';
import type { JSX } from '@solidjs/web';

import { CONTACT } from '../../lib/nav/addresses';
import { SeoHead } from '../../lib/seo';
import { PublicFooter } from '../PublicFooter';
import { FOCUS } from '../ui/styles';

// Every link in a policy reads the same, so the pages write plain <a>.
const PROSE_LINKS =
  '[&_a]:underline [&_a]:underline-offset-2 [&_a]:text-orb-accent-text [&_a]:rounded-orb-xs [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-2 [&_a:focus-visible]:outline-orb-accent-strong';

export function LegalPage(props: {
  title: string;
  description: string;
  path: string;
  updated: string;
  /** The section titles, in order: section `n` is the nth of these. */
  contents?: string[];
  children: JSX.Element;
}) {
  return (
    <>
      <main class={['mx-auto max-w-2xl px-orb-4 py-10 text-orb-text sm:py-14', PROSE_LINKS]}>
        <SeoHead
          title={props.title}
          description={props.description}
          path={props.path}
          image={`/og${props.path}.png`}
        />
        <h1 class="text-3xl font-semibold tracking-tight text-balance">
          {props.title.split(' — ')[0]}
        </h1>
        <p class="mt-orb-2 text-orb-sm text-orb-text-3">Last changed {props.updated}</p>
        {props.contents && (
          <nav aria-label="On this page" class="mt-orb-5 rounded-orb-md bg-orb-bg-1 p-orb-4">
            <ol class="grid list-decimal pl-5 text-orb-base sm:grid-cols-2 sm:gap-x-8">
              <For each={props.contents}>
                {(title, i) => (
                  <li>
                    <a
                      href={`#s${i() + 1}`}
                      class={`inline-block py-orb-1 pointer-coarse:py-orb-2 ${FOCUS}`}
                    >
                      {title}
                    </a>
                  </li>
                )}
              </For>
            </ol>
          </nav>
        )}
        <div class="mt-orb-6 space-y-8 text-orb-base leading-relaxed text-orb-text-2">
          {props.children}
        </div>
        <p class="mt-10 border-t border-orb-line pt-orb-4 text-orb-sm text-orb-text-3">
          Questions about this page? <a href={CONTACT}>Contact us</a>.
        </p>
      </main>
      <PublicFooter />
    </>
  );
}

/** A numbered section of a legal page; `#s<n>` links to it. */
export function LegalSection(props: { n: string; title: string; children: JSX.Element }) {
  return (
    <section id={`s${props.n}`} class="scroll-mt-20">
      <h2 class="text-orb-lg font-semibold tracking-tight text-orb-text">
        {props.n}. {props.title}
      </h2>
      <div class="mt-orb-2 space-y-orb-2">{props.children}</div>
    </section>
  );
}
