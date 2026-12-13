// The footer of the public pages: the other public pages and nothing from the
// app (ADR-0036).
import { For } from 'solid-js';

import { BLOG, CONTACT, MCP_DOCS, PRIVACY, TERMS } from '../lib/nav/addresses';
import { brand } from '../lib/brand';
import { FOCUS } from './ui/styles';

const LINKS = [
  { href: MCP_DOCS, label: 'Docs' },
  { href: BLOG, label: 'Blog' },
  { href: TERMS, label: 'Terms' },
  { href: PRIVACY, label: 'Privacy' },
  { href: CONTACT, label: 'Contact' },
  { href: brand.social[0]!, label: 'Source' },
];

export function PublicFooter() {
  return (
    <footer class="border-t border-orb-line">
      <div class="mx-auto flex max-w-5xl flex-col gap-orb-3 px-orb-4 py-orb-6 text-orb-sm text-orb-text-2">
        <nav aria-label="About" class="-mx-orb-2 flex flex-wrap">
          <For each={LINKS}>
            {(link) => (
              <a
                href={link.href}
                class={`flex min-h-11 items-center rounded-orb-sm px-orb-2 underline-offset-2 hover:text-orb-text hover:underline ${FOCUS}`}
              >
                {link.label}
              </a>
            )}
          </For>
        </nav>
        <p>
          © {brand.name}. Source-available under the PolyForm Noncommercial License 1.0.0: free for
          personal, research and noncommercial use; commercial use needs a separate licence.
        </p>
      </div>
    </footer>
  );
}
