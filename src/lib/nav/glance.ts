// A glance (journeys: Navigation) is a temporary history step: back closes it,
// and going somewhere from inside it replaces the step (history.ts does that),
// so back from there returns to what was under the glance.
export const isGlance = () => !!(window.history.state as { orbGlance?: boolean } | null)?.orbGlance;

export function openGlance(onBack: () => void) {
  // The router's own state stays on the step; history.ts stamps a fresh entry.
  window.history.pushState({ ...(window.history.state as object), orbGlance: true }, '');
  const pop = () => {
    if (isGlance()) return;
    release();
    onBack();
  };
  const release = () => window.removeEventListener('popstate', pop);
  window.addEventListener('popstate', pop);
  return {
    release,
    /** Closed by hand: take the step back off. */
    close() {
      release();
      if (isGlance()) window.history.back();
    },
  };
}

export type Glance = ReturnType<typeof openGlance>;
