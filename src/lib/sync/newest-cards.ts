// A card never goes back to an older version of itself.
//
// Board snapshots reach the engine from several places (the live fold,
// the refresh after a write, the poll, the cache) and can arrive out of
// order. An older one used to move a card back to where it had been.
// The server stamps updated_at on every card write, so a row older than
// one already seen is stale and the newer row stands in for it.
import type { BoardSnapshot } from '../boards';

type Card = BoardSnapshot['cards'][number];

export function createNewestCards(): (snapshot: BoardSnapshot) => BoardSnapshot {
  const newest = new Map<string, Card>();
  return (snapshot) => {
    let replaced = false;
    const cards = snapshot.cards.map((card) => {
      const held = newest.get(card.id);
      if (held && Date.parse(card.updated_at) < Date.parse(held.updated_at)) {
        replaced = true;
        return held;
      }
      newest.set(card.id, card);
      return card;
    });
    // The same object when nothing was stale: the engine compares by
    // reference to tell its empty seed from a real emission.
    return replaced ? { ...snapshot, cards } : snapshot;
  };
}
