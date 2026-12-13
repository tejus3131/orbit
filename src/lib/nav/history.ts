// The only code that touches the History API (ADR-0036). Each entry carries
// an id (what view memory is kept under), its depth (so the in-app back arrow
// never leaves Orbit) and the address before it (so closing a panel can go
// back instead of adding a step).

export type EntryState = { orbEntry: string; orbDepth: number; orbPrev: string | null };

type Raw = Record<string, unknown> | null;

const here = () => window.location.pathname + window.location.search;
const newId = () => Math.random().toString(36).slice(2, 10);

export function currentEntry(): EntryState | null {
  if (typeof window === 'undefined') return null;
  const state = window.history.state as Raw;
  return typeof state?.orbEntry === 'string' ? (state as unknown as EntryState) : null;
}

let installed = false;
const leaving = new Set<() => void>();

/** Run just before a new entry is added, while the old page is still up. */
export function onLeaveEntry(run: () => void): () => void {
  leaving.add(run);
  return () => leaving.delete(run);
}

/** Stamp every entry the app (or the router) writes. Idempotent. */
export function installHistory(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const history = window.history;
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  history.pushState = (state: unknown, unused: string, url?: string | URL | null) => {
    for (const run of leaving) run();
    const from = currentEntry();
    // Going on from a glance (nav/glance.ts) takes its place.
    if ((history.state as Raw)?.orbGlance) {
      replace(
        {
          ...(state as Raw),
          orbEntry: newId(),
          orbDepth: from?.orbDepth ?? 0,
          orbPrev: from?.orbPrev ?? null,
        },
        unused,
        url,
      );
      return;
    }
    push(
      {
        ...(state as Raw),
        // A glance is the same view, so it keeps the entry view memory is
        // under: closing it never puts an older scroll back.
        orbEntry: (state as Raw)?.orbGlance && from ? from.orbEntry : newId(),
        orbDepth: (from?.orbDepth ?? 0) + 1,
        orbPrev: here(),
      },
      unused,
      url,
    );
  };
  history.replaceState = (state: unknown, unused: string, url?: string | URL | null) => {
    const keep = currentEntry() ?? { orbEntry: newId(), orbDepth: 0, orbPrev: null };
    replace(
      {
        ...(state as Raw),
        orbEntry: keep.orbEntry,
        orbDepth: keep.orbDepth,
        orbPrev: keep.orbPrev,
      },
      unused,
      url,
    );
  };
  // The page we arrived on: a refresh keeps its stamp, a fresh open gets one.
  if (!currentEntry()) history.replaceState(history.state, '');
}

/** Is there an Orbit page behind this one? */
export function canGoBack(): boolean {
  return (currentEntry()?.orbDepth ?? 0) > 0;
}
