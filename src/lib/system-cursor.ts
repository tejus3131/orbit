// Whether this device keeps its own cursor instead of Orbit's. The attribute is
// set before the first paint by no-flash-script.ts.
const KEY = 'orb-system-cursor';

export const systemCursor = () => document.documentElement.hasAttribute('data-system-cursor');

export function setSystemCursor(on: boolean): void {
  document.documentElement.toggleAttribute('data-system-cursor', on);
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // blocked storage: the choice lasts only this visit
  }
}
