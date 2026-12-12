// The footer of the public pages: the other public pages and nothing from the
// app (ADR-0036). A blog link joins when the blog does.
import { brand } from '../lib/brand';
import { CONTACT, PRIVACY, TERMS } from '../lib/nav/addresses';

const LINK = 'hover:text-orb-text underline-offset-2 hover:underline';

export function PublicFooter() {
  return (
    <footer class="mx-auto max-w-3xl px-4 py-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
      <nav aria-label="About" class="flex flex-wrap justify-center gap-x-4 gap-y-1">
        <a href={TERMS} class={LINK}>
          Terms
        </a>
        <a href={PRIVACY} class={LINK}>
          Privacy
        </a>
        <a href={CONTACT} class={LINK}>
          Contact
        </a>
      </nav>
      <p class="mt-2">© {brand.name}</p>
    </footer>
  );
}
