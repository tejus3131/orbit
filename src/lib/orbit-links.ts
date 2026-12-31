// What an Orbit address points to, so that a pasted link can show as a chip.
export type OrbitReference = {
  kind: 'team' | 'tag' | 'card' | 'board' | 'message' | 'comment';
  id: string;
  label: string;
};

/** Null when the address is not Orbit's, not visible to this person, or
 *  nobody can say right now: it then stays an ordinary link. */
export async function referenceForUrl(_url: string): Promise<OrbitReference | null> {
  return null;
}
