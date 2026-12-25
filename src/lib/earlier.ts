/** The newest window each conversation opens with, and an older page of it. */
export const COMMENTS_PAGE = 30;
export const CHAT_PAGE = 100;
export const EVENTS_PAGE = 100;

/**
 * Whether older rows can exist above the loaded ones. A window that is not
 * full holds everything. A full one can too, when it ends exactly at the first
 * row: messages are numbered from 1 in their channel, and a card's history
 * starts with its creation.
 */
export function mayHaveEarlier(
  /** Rows the server sent; one still being sent does not fill the window. */
  windowSize: number,
  page: number,
  first: { seq?: number | null; kind?: string } | undefined,
): boolean {
  if (!first || first.seq === 1 || first.kind === 'created') return false;
  return windowSize >= page;
}
