// Where you have been, on this device: the boards under Home in the left
// pane, and the palette's first list. Kept in the user-scoped cache, which sign-out
// purges, so a shared device shows nobody else's trail.
import { createSignal } from 'solid-js';

import { cacheGet, cachePut } from '../cache';

export type Place = {
  href: string;
  title: string;
  /** The board a card is on; empty for a board. */
  context: string;
  boardId: string;
  at: number;
};

const KEY = 'places';
const MAX = 20;

const [places, setPlaces] = createSignal<Place[]>([], { ownedWrite: true });
export { places };

let loaded: Promise<Place[]> | null = null;
// Moves on when the account does, so a read for the last one cannot land.
let generation = 0;

export function loadPlaces(): Promise<Place[]> {
  const at = generation;
  loaded ??= cacheGet<Place[]>(KEY).then((saved) => {
    if (at === generation) setPlaces(saved ?? []);
    return saved ?? [];
  });
  return loaded;
}

/** Who is signed in is now known, or changed: forget what was read and, if a
 *  screen already asked, read this account's. */
export function forgetPlaces(): void {
  const wanted = loaded !== null;
  generation += 1;
  loaded = null;
  setPlaces([]);
  if (wanted) void loadPlaces();
}

export function remember(list: readonly Place[], place: Place): Place[] {
  return [place, ...list.filter((entry) => entry.href !== place.href)].slice(0, MAX);
}

/** `leaving` stamps a place again on the way out, so what was watched live is
 *  not counted as new later; it never adds one this account does not have.
 *  Calls queue behind each other, so none overwrites the one before. */
export function visit(place: Omit<Place, 'at'>, leaving = false): Promise<void> {
  const at = generation;
  loaded = loadPlaces().then((list) => {
    if (at !== generation || (leaving && !list.some((entry) => entry.href === place.href))) {
      return list;
    }
    const next = remember(list, { ...place, at: Date.now() });
    setPlaces(next);
    cachePut(KEY, next);
    return next;
  });
  return loaded.then(() => {});
}
