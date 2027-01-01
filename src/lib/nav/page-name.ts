// What the thing on this page is called, for the trail in the top bar. The page
// knows the name once it has loaded; the frame above it does not. Kept with
// the id, so a name never stands above another page.
import type { JSX } from '@solidjs/web';
import { createEffect, createSignal } from 'solid-js';

const [named, setNamed] = createSignal<{ id: string; name: string } | null>(null, {
  ownedWrite: true,
});

export const pageName = (id: string | undefined) => {
  const now = named();
  return now && now.id === id ? now.name : null;
};

export function namePage(id: () => string, name: () => string | null | undefined) {
  createEffect(
    () => [id(), name()] as const,
    ([of, called]) => {
      if (called) setNamed({ id: of, name: called });
    },
  );
}

type Title = () => JSX.Element;
const [titled, setTitled] = createSignal<{ id: string; title: Title } | null>(null, {
  ownedWrite: true,
});

/** What a board or a conversation puts at the end of the trail itself: its name,
 *  and what can be done to it. It is that page's only title. */
export const pageTitle = (id: string | undefined) => {
  const now = titled();
  return now && now.id === id ? now.title : null;
};

export function titlePage(id: () => string, title: Title) {
  createEffect(
    () => id(),
    (of) => {
      const mine = { id: of, title };
      setTitled(mine);
      return () => setTitled((now) => (now === mine ? null : now));
    },
  );
}
