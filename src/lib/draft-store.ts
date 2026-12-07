// Unsent-draft persistence (#123): a draft typed into a board chat or a
// card's comment composer must survive the surface dying under it — an
// access revocation flips the open board to its 403 face in-frame and
// unmounts the panel/drawer, and the text would die with its signal.
// The draft is saved on the device (localStorage, the same per-device
// posture as the collapse prefs and seen stamps) as it is typed, and
// restored the next time the surface opens. Sending or clearing the box
// removes it. Storage failures (private mode) degrade to the in-memory
// draft for the visit.
const KEY_PREFIX = 'orb-draft:';

/** The saved draft for a surface key (`chat:<boardId>`, `comment:<cardId>`),
 *  or '' when none is saved (or storage is unreachable). */
export function loadDraft(key: string): string {
  try {
    return localStorage.getItem(KEY_PREFIX + key) ?? '';
  } catch {
    return '';
  }
}

/** Save (or, for an empty text, remove) the draft for a surface key. */
export function saveDraft(key: string, text: string): void {
  try {
    if (text) localStorage.setItem(KEY_PREFIX + key, text);
    else localStorage.removeItem(KEY_PREFIX + key);
  } catch {
    // private mode — the draft lives in memory for this visit
  }
}
