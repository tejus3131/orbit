// Which addresses of a message get a preview under it.

/** More would push the conversation apart. */
const MOST = 2;
/** These already play in the message (markdown.ts). */
const PLAYS = /^(?:www\.|m\.)?(?:youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com)$/;

/** The first addresses of other sites, each once. Not from code, not pictures. */
export function previewLinks(body: string, ownHost: string): string[] {
  const text = body
    .replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  const found: string[] = [];
  for (const [raw] of text.matchAll(/https?:\/\/[^\s<>"'`\]]+/g)) {
    let address = raw;
    // The end of `(https://…)`, `[x](https://…)` or of a sentence.
    for (;;) {
      const open = address.split('(').length;
      const shorter =
        address.split(')').length > open
          ? address.slice(0, address.lastIndexOf(')'))
          : address.replace(/[.,;:!?*_~]+$/, '');
      if (shorter === address) break;
      address = shorter;
    }
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      continue;
    }
    if (url.host === ownHost || PLAYS.test(url.hostname) || found.includes(url.href)) continue;
    found.push(url.href);
    if (found.length === MOST) break;
  }
  return found;
}
