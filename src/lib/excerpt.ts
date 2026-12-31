// Markdown as one plain line, for a quote or a notification.
import { decodeLabel, LABEL } from './reference-label';

const REFERENCE = new RegExp(String.raw`!?\[(${LABEL}*)\]\(([^)\n]*)\)`, 'g');

/** Markdown as one plain line. `nameOf` gives a mentioned team or person the
 *  name they have now. */
export function excerptOf(body: string, nameOf?: (teamId: string) => string | undefined): string {
  return (
    body
      .replace(REFERENCE, (_all, label: string, href: string) => {
        if (href.startsWith('all:')) return '@All';
        const text = decodeLabel(label);
        if (!href.startsWith('team:')) return text;
        return `@${nameOf?.(href.slice(5)) ?? text.replace(/^@/, '')}`;
      })
      // The cut can go through a link.
      .replace(/!?\[[^\]\n]*(\]\([^)\n]*)?$/, '')
      .replace(/^\s*(```\S*|[-*_]{3,}|\|?[\s:|-]+\|)\s*$/gm, '')
      .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
      .replace(/(\*\*|__|~~|`)/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160)
  );
}
