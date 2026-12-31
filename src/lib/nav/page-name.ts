// What the thing on this page is called, for the trail in the top bar. The page
// knows the name once it has loaded; the frame above it does not. Kept with
// the id, so a name never stands above another page.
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
