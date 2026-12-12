// Where you have been, on this device: Home's Continue and Recent boards, and
// the palette's first list. Kept in the user-scoped cache, which sign-out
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

export async function visit(place: Omit<Place, 'at'>): Promise<void> {
  const next = remember(await loadPlaces(), { ...place, at: Date.now() });
  loaded = Promise.resolve(next);
  setPlaces(next);
  cachePut(KEY, next);
}
