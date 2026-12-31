// The footer of the public pages: what Orbit is, the other public pages, and
// nothing from the app (ADR-0036). It sits at the bottom of the window when a
// page is short (`.public-page` in app.css).
import { For } from 'solid-js';

import { art, brand } from '../lib/brand';
import { BLOG, CONTACT, MCP_DOCS, PRIVACY, TERMS, USAGE_DATA } from '../lib/nav/addresses';
import { FOCUS } from './ui/styles';

const REPO = brand.social[0]!;
const COLUMNS = [
  {
    title: 'Product',
    links: [
      { href: '/', label: 'Overview' },
      { href: `${REPO}/releases`, label: 'What’s new' },
      { href: REPO, label: 'Source' },
    ],
  },
  {
    title: 'Learn',
    links: [
      { href: MCP_DOCS, label: 'Docs' },
      { href: BLOG, label: 'Blog' },
      { href: `${MCP_DOCS}#tools`, label: 'Agent tools' },
    ],
  },
  {
    title: 'Trust',
    links: [
      { href: PRIVACY, label: 'Privacy' },
      { href: TERMS, label: 'Terms' },
      { href: USAGE_DATA, label: 'What we record' },
      { href: CONTACT, label: 'Contact' },
    ],
  },
];

export function PublicFooter() {
  return (
    <footer class="border-t border-orb-line bg-orb-bg-1 text-orb-base text-orb-text-2">
      <div class="mx-auto grid max-w-5xl gap-10 px-orb-4 pt-12 pb-10 md:grid-cols-[1fr_auto] md:gap-20">
        <div>
          <a
            href="/"
            class={`inline-flex min-h-11 items-center gap-orb-3 rounded-orb-sm text-xl font-semibold tracking-tight text-orb-text ${FOCUS}`}
          >
            <img src={art('/icons/icon-192.png')} alt="" width="32" height="32" loading="lazy" />
            {brand.name}
          </a>
          <p class="mt-orb-2 max-w-xs text-base leading-relaxed">{brand.tagline}.</p>
        </div>
        <nav
          aria-label="About"
          class="grid grid-cols-2 gap-x-10 gap-y-8 sm:grid-cols-3 sm:gap-x-16"
        >
          <For each={COLUMNS}>
            {(column) => (
              <div>
                <h2 class="font-semibold text-orb-text">{column.title}</h2>
                <ul class="mt-orb-2">
                  <For each={column.links}>
                    {(link) => (
                      <li>
                        <a
                          href={link.href}
                          class={`-mx-orb-1 inline-flex min-h-9 items-center rounded-orb-sm px-orb-1 underline-offset-4 hover:text-orb-text hover:underline pointer-coarse:min-h-11 ${FOCUS}`}
                        >
                          {link.label}
                        </a>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            )}
          </For>
        </nav>
      </div>
      <div class="border-t border-orb-line">
        <p class="mx-auto max-w-5xl px-orb-4 py-orb-5 text-orb-sm text-orb-text-3">
          © {brand.name}. Free for personal, research and noncommercial use under the{' '}
          <a
            href={`${REPO}/blob/main/LICENSE`}
            class={`rounded-orb-xs underline underline-offset-2 hover:text-orb-text ${FOCUS}`}
          >
            PolyForm Noncommercial License
          </a>
          . Commercial use needs a separate licence.
        </p>
      </div>
    </footer>
  );
}
