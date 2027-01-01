// Card body rendering — the GitHub-PR-style experience: markdown, images,
// embedded video links, #number citations that link to the referenced
// card, and @mentions stored BY USER ID (renames can't break them; the
// chip always shows the member's current display name). Everything is
// sanitized; embeds are host-whitelisted.
import { marked, type Parser, type Token } from 'marked';
import DOMPurify from 'dompurify';

import { orbitTarget, type OrbitTarget } from './nav/orbit-url';
import { LABEL } from './reference-label';

marked.setOptions({ gfm: true, breaks: true });

/** Only real UUIDs may become board references — anything else stays
 *  plain text (a board:<junk> href must never flow into routing). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VIDEO_HOSTS: Record<string, (id: string) => string> = {
  'youtube.com': (id) => `https://www.youtube.com/embed/${id}`,
  'youtu.be': (id) => `https://www.youtube.com/embed/${id}`,
  'vimeo.com': (id) => `https://player.vimeo.com/video/${id}`,
};

/** Bare YouTube/Vimeo URLs become embeds (the GitHub trick, minus GitHub). */
function videoEmbed(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\./, '');
  const embed = VIDEO_HOSTS[host];
  if (!embed) return null;
  const id =
    host === 'youtu.be'
      ? parsed.pathname.replace(/^\//, '')
      : parsed.pathname.replace(/^\/(?:embed\/|watch\/)?/, '').split('/')[0];
  if (!id) return null;
  return `<iframe src="${embed(id)}" allowfullscreen loading="lazy" sandbox="allow-scripts allow-same-origin allow-presentation" style="aspect-ratio:16/9;width:100%;height:auto;border:0;border-radius:8px"></iframe>`;
}

const OLD_MENTION = new RegExp(String.raw`@\[(${LABEL}+)\]\(team:([0-9a-f-]{36})\)`, 'g');
const LINK = new RegExp(String.raw`\[${LABEL}*\]\([^)\n]*\)`, 'g');

/** Reference pre-pass: #12 citations become links the drawer delegates
 *  (data-card-ref carries the number; the click opens that card), and old
 *  @-prefixed mentions ([@Name](team:…) written before the chip carried
 *  its own @) lose the stray @ so the chip isn't doubled. Only numbers of
 *  cards that actually exist become citations — a bare #3 stays prose.
 *  Existing [label](href) spans (mentions, tags, cross-board refs whose
 *  labels may contain #N) are protected — the citation pass must never
 *  rewrite inside them. */
function withReferences(markdown: string, cardNumbers?: number[]): string {
  const known = cardNumbers ? new Set(cardNumbers) : null;
  const spans: string[] = [];
  const stash = (all: string) => {
    spans.push(all);
    return `\u0001${spans.length - 1}\u0001`;
  };
  const protectedText = markdown
    // Old @-prefixed mentions lose the stray @ first (the chip carries it).
    .replace(OLD_MENTION, '[$1](team:$2)')
    // Then protect every existing link span.
    .replace(LINK, (all) => stash(all));

  const converted = protectedText.replace(
    // Don't touch URLs (#/path fragments) or code spans.
    /(^|[^/\w&])#(\d+)\b/g,
    (all, lead: string, num: string) => {
      if (known && !known.has(Number(num))) return all;
      return `${lead}[#${num}](orbit-card-ref:${num})`;
    },
  );
  return converted.replace(
    /\u0001(\d+)\u0001/g,
    (_all, index: string) => spans[Number(index)] ?? '',
  );
}

interface LinkToken {
  href: string;
  title?: string | null;
  tokens?: { type?: string; text?: string; raw?: string }[];
}
/** The label as written, but `\[` shows as `[`. */
const labelOf = (tokens: LinkToken['tokens']): string =>
  (tokens ?? [])
    .map((t) => (t.type === 'escape' ? `&#${t.text?.charCodeAt(0)};` : (t.raw ?? t.text ?? '')))
    .join('');
interface ImageToken {
  href: string;
  title?: string | null;
}

const renderer = {
  link(this: { parser: Parser }, { href, title, tokens }: LinkToken) {
    if (href.startsWith('orbit-card-ref:')) {
      const num = href.replace('orbit-card-ref:', '');
      return `<a href="#card-${num}" data-card-ref="${num}" title="Card #${num}">#${num}</a>`;
    }
    // Board-only references travel as board:<uuid> — the chip names the
    // board itself; the click routes to it. Backlink bodies append
    // ?m=<message-id> so the click can land ON the citing message.
    if (href.startsWith('board:')) {
      const [boardId, query] = href.replace('board:', '').split('?');
      const label = labelOf(tokens) || 'board';
      if (!UUID.test(boardId)) return label;
      const anchor = new URLSearchParams(query ?? '').get('m');
      return `<a href="#board-${boardId}" data-board-id="${boardId}"${anchor ? ` data-message-id="${anchor}"` : ''}>${label}</a>`;
    }
    // Cross-board card references travel as card:<uuid> — the label reads
    // "Board #12"; the click routes to that board. Backlink bodies append
    // ?c=<comment-id> or ?e=description so the click lands on the citing
    // comment / description event.
    if (href.startsWith('card:')) {
      const [cardId, query] = href.replace('card:', '').split('?');
      const label = labelOf(tokens) || 'card';
      if (!UUID.test(cardId)) return label;
      const params = new URLSearchParams(query ?? '');
      const attrs = [
        params.get('c') ? ` data-comment-id="${params.get('c')}"` : '',
        params.get('e') ? ` data-event="${params.get('e')}"` : '',
      ].join('');
      return `<a href="#card-${cardId}" data-card-id="${cardId}"${attrs}>${label}</a>`;
    }
    // Tag references travel as tag:<uuid> — the chip links to search.
    if (href.startsWith('tag:')) {
      const tagId = href.replace('tag:', '');
      const label = labelOf(tokens) || 'tag';
      return `<a href="#tag-${tagId}" data-tag-id="${tagId}">${label}</a>`;
    }
    // Team mentions travel as team:<uuid> — the chip shows the team's
    // current name (like member mentions, with the @ GitHub-style).
    if (href.startsWith('team:')) {
      const teamId = href.replace('team:', '');
      const label = labelOf(tokens) || 'team';
      return `<a href="#team-${teamId}" data-team-id="${teamId}">${label}</a>`;
    }
    // One message of a board chat, or one comment of a card. A plain address
    // under the chip, so it also opens in a new tab.
    const said = href.match(/^(message|comment):(.*)$/);
    if (said) {
      const label = labelOf(tokens) || said[1];
      if (!UUID.test(said[2])) return label;
      return `<a href="/m/${said[2]}" data-${said[1]}-id="${said[2]}">${label}</a>`;
    }
    // @all travels as all:everyone — the broadcast chip.
    if (href.startsWith('all:')) {
      return `<a href="#all" data-all="1">All</a>`;
    }
    const embed = videoEmbed(href);
    if (embed) return embed;
    const label = this.parser.parseInline((tokens ?? []) as Token[]);
    return `<a href="${href}" rel="noopener noreferrer"${title ? ` title="${title}"` : ''}>${label}</a>`;
  },
  image({ href, title }: ImageToken) {
    return `<img src="${href}" alt="${title ?? ''}" loading="lazy" style="max-width:100%;border-radius:8px" />`;
  },
} as never;

marked.use({ renderer });

type MentionMember = {
  user_id: string;
  person_id: string;
  display_name: string | null;
  email: string | null;
};

/** What counts as REAL in this board's markdown. */
export interface MarkdownContext {
  /** Members by id — mention chips show their CURRENT display name. */
  members?: MentionMember[];
  /** Card numbers that exist (#citations — org-wide). */
  cardNumbers?: number[];
  /** number → which board it lives on (chips read "Board #12"). */
  cardRefs?: Map<number, { title: string | null; board: string }>;
  /** Cards the VIEWER can reach (this board + every board they can see).
   *  Cross-board references outside this set render as "private" — the
   *  board name and number stay hidden (Slack-style). */
  accessibleCardIds?: Set<string>;
  /** The workspace's teams — team chips show their current name. */
  teams?: { id: string; name: string }[];
  /** Cross-board cards by id — chips read "Board › Card title". */
  crossCards?: Map<string, { title: string | null; board: string }>;
  /** Boards the VIEWER can reach — board chips show the board's current
   *  name; boards outside the set render locked (Slack-style "private"),
   *  so a cited board's name never leaks to members who can't see it. */
  boards?: { id: string; name: string }[];
  /** The workspace's tag vocabulary — tag chips show their CURRENT name
   *  (renames update everywhere, like member and team chips). */
  tags?: { id: string; name: string }[];
  /** What an address names that none of these lists knows: undefined while
   *  nobody knows, null when it is not there for this reader. */
  nameOf?: (target: OrbitTarget) => { kind: string; id: string; label: string } | null | undefined;
}

/**
 * Render a card body / description to sanitized HTML. Callers delegate
 * clicks on `[data-card-ref]` (open cards) and `[data-user-id]` (member
 * profile, later) themselves.
 */
export function renderMarkdown(source: string, context?: MarkdownContext): string {
  const raw = marked.parse(withReferences(source ?? '', context?.cardNumbers)) as string;
  const clean = DOMPurify.sanitize(raw, {
    ADD_ATTR: [
      'target',
      'allow',
      'allowfullscreen',
      'frameborder',
      'sandbox',
      'loading',
      'data-card-ref',
      'data-card-id',
      'data-tag-id',
      'data-team-id',
      'data-all',
      'data-board-id',
      'data-message-id',
      'data-comment-id',
      'data-event',
    ],
    ADD_TAGS: ['iframe'],
  });
  // Defense in depth: only whitelisted embed hosts may frame.
  const doc = new DOMParser().parseFromString(clean, 'text/html');
  for (const frame of [...doc.querySelectorAll('iframe')]) {
    // Parse and compare hosts exactly — a substring prefix check would
    // also accept lookalike hosts like https://youtube.com.evil.com.
    const src = frame.getAttribute('src') ?? '';
    const host = (() => {
      try {
        const parsed = new URL(src);
        if (parsed.protocol !== 'https:') return null;
        return parsed.hostname.replace(/^www\./, '');
      } catch {
        return null;
      }
    })();
    const ok = host === 'player.vimeo.com' || Object.keys(VIDEO_HOSTS).includes(host ?? '');
    if (!ok) frame.remove();
  }
  if (context) nameAddresses(doc, context);
  styleReferences(
    doc,
    context?.members,
    context?.accessibleCardIds,
    context?.teams,
    context?.cardRefs,
    context?.crossCards,
    context?.tags,
    context?.boards,
  );
  // A chip in text acts as a link, for the keyboard too.
  for (const chip of doc.querySelectorAll<HTMLElement>(
    '.orb-mention, .orb-card-ref, .orb-board-ref, .orb-tag-ref',
  )) {
    if (!Object.keys(chip.dataset).length) continue;
    chip.tabIndex = 0;
    chip.setAttribute('role', 'link');
  }
  // A wide table scrolls in a box of its own, reachable from the keyboard.
  for (const table of doc.querySelectorAll('table')) {
    const box = doc.createElement('div');
    box.className = 'orb-table';
    box.tabIndex = 0;
    table.replaceWith(box);
    box.append(table);
  }
  return doc.body.innerHTML;
}

/** A bare address of this Orbit, from before a paste became a mention or from
 *  an agent, reads as what it points to: by what this reader's screen knows,
 *  then by asking. Until the answer comes it stays the address it is. */
function nameAddresses(doc: Document, context: MarkdownContext): void {
  for (const link of [...doc.querySelectorAll('a[href]')]) {
    const href = link.getAttribute('href') ?? '';
    if (link.textContent !== href) continue;
    const target = orbitTarget(href);
    if (!target) continue;
    const boardOf = (id?: string) => context.boards?.find((board) => board.id === id)?.name;
    const cardOf = (id?: string) => (id ? context.crossCards?.get(id) : undefined);
    const point = (attribute: string, id: string, label: string) => {
      link.setAttribute(attribute, id);
      link.textContent = label;
    };
    if (target.kind === 'board') {
      const name = boardOf(target.id);
      if (name) point('data-board-id', target.id, name);
    } else if (target.kind === 'card') {
      if (cardOf(target.id)) point('data-card-id', target.id, 'card');
    } else if (target.kind === 'tag') {
      const tag = context.tags?.find((entry) => entry.id === target.id);
      if (tag) point('data-tag-id', tag.id, tag.name);
    } else if (target.kind === 'message') {
      const board = boardOf(target.boardId);
      if (board) point('data-message-id', target.id, `Message in ${board}`);
    } else if (target.kind === 'comment') {
      const card = cardOf(target.cardId);
      if (card) point('data-comment-id', target.id, `Comment on ${card.title ?? card.board}`);
    } else {
      const person = context.members?.find((member) =>
        target.kind === 'user' ? member.user_id === target.id : member.person_id === target.id,
      );
      const id = person?.person_id ?? target.id;
      if (person || context.teams?.some((team) => team.id === id)) point('data-team-id', id, '');
    }
    if (link.textContent !== href || !context.nameOf) continue;
    const found = context.nameOf(target);
    if (found === undefined) continue;
    if (!found) {
      const shut = doc.createElement('span');
      shut.className = 'orb-locked-ref';
      shut.textContent = `private ${target.kind === 'user' || target.kind === 'team' ? 'profile' : target.kind}`;
      // A message shows itself below when it was shared to everyone here.
      if (target.kind === 'message' || target.kind === 'comment')
        shut.textContent = `a ${target.kind}`;
      link.replaceWith(shut);
    } else if (found.kind === 'message' || found.kind === 'comment') {
      point(`data-${found.kind}-id`, found.id, found.label);
    } else {
      // Its own address takes you there; the name is all that changes.
      const sign = { tag: '#', team: '@' }[found.kind] ?? '';
      link.className = 'orb-board-ref';
      link.textContent = `${sign}${found.label}`;
    }
  }
}

/** Reference anchors become chips: mentions wear the member's CURRENT
 *  display name (renames update every old comment and card); cross-board
 *  cards and tags get their own chips. */
function styleReferences(
  doc: Document,
  members?: MentionMember[],
  accessibleCardIds?: Set<string>,
  teams?: { id: string; name: string }[],
  cardRefs?: Map<number, { title: string | null; board: string }>,
  crossCards?: Map<string, { title: string | null; board: string }>,
  tags?: { id: string; name: string }[],
  boards?: { id: string; name: string }[],
): void {
  for (const anchor of [...doc.querySelectorAll('a[data-card-ref]')]) {
    const num = Number(anchor.getAttribute('data-card-ref'));
    const ref = cardRefs?.get(num);
    const chip = doc.createElement('span');
    chip.className = 'orb-card-ref';
    chip.setAttribute('data-card-ref', anchor.getAttribute('data-card-ref') ?? '');
    // "Board › Card title" — the board disambiguates the number, the title
    // says what it actually is (falls back to "Board #N" without data).
    chip.textContent = ref
      ? ref.title
        ? `${ref.board} › ${ref.title}`
        : `${ref.board} #${num}`
      : `#${num}`;
    chip.title = ref?.title ?? '';
    anchor.replaceWith(chip);
  }
  for (const anchor of [...doc.querySelectorAll('a[data-card-id]')]) {
    const cardId = anchor.getAttribute('data-card-id') ?? '';
    const chip = doc.createElement('span');
    // References the viewer can't reach render as private — no board name,
    // no number (RLS keeps the data hidden; so does the presentation).
    if (accessibleCardIds && !accessibleCardIds.has(cardId)) {
      chip.className = 'orb-locked-ref';
      chip.textContent = 'private card';
      anchor.replaceWith(chip);
      continue;
    }
    chip.className = 'orb-card-ref';
    chip.setAttribute('data-card-id', cardId);
    // Backlink anchors ride along: the click opens the citing comment /
    // description event, not just the card.
    if (anchor.hasAttribute('data-comment-id')) {
      chip.setAttribute('data-comment-id', anchor.getAttribute('data-comment-id') ?? '');
    }
    if (anchor.hasAttribute('data-event')) {
      chip.setAttribute('data-event', anchor.getAttribute('data-event') ?? '');
    }
    const cross = crossCards?.get(cardId);
    // "Board › Card title" — same shape as # citations.
    chip.textContent = cross
      ? cross.title
        ? `${cross.board} › ${cross.title}`
        : cross.board
      : (anchor.textContent ?? 'card');
    anchor.replaceWith(chip);
  }
  // Board chips: the viewer's boards resolve to their CURRENT name;
  // boards the viewer can't reach render locked — the backlink must not
  // name a board its readers may have no access to (cards already had
  // this gate; boards didn't).
  const boardById = new Map((boards ?? []).map((b) => [b.id, b]));
  for (const anchor of Array.from(doc.querySelectorAll('a[data-board-id]'))) {
    const chip = doc.createElement('span');
    const boardId = anchor.getAttribute('data-board-id') ?? '';
    const known = boardById.get(boardId);
    if (boards && !known) {
      chip.className = 'orb-locked-ref';
      chip.textContent = 'private board';
      anchor.replaceWith(chip);
      continue;
    }
    chip.className = 'orb-board-ref';
    chip.setAttribute('data-board-id', boardId);
    // The backlink's source anchor rides along: the click lands ON the
    // citing message, not just the board.
    if (anchor.hasAttribute('data-message-id')) {
      chip.setAttribute('data-message-id', anchor.getAttribute('data-message-id') ?? '');
    }
    chip.textContent = known?.name ?? anchor.textContent ?? 'board';
    anchor.replaceWith(chip);
  }
  // What is left with a message's id is a message's own chip. The address is
  // written here, never taken from the text.
  for (const anchor of doc.querySelectorAll('a[data-message-id], a[data-comment-id]')) {
    const id = anchor.getAttribute('data-message-id') ?? anchor.getAttribute('data-comment-id');
    if (!UUID.test(id ?? '')) {
      anchor.removeAttribute('data-message-id');
      anchor.removeAttribute('data-comment-id');
      continue;
    }
    anchor.className = 'orb-message-ref';
    anchor.setAttribute('href', `/m/${encodeURIComponent(id ?? '')}`);
    anchor.removeAttribute('target');
  }
  // Tag chips: the tag's CURRENT name (renames update everywhere); the
  // label in the text is a snapshot for the fallback.
  const tagsById = new Map((tags ?? []).map((tag) => [tag.id, tag]));
  for (const anchor of [...doc.querySelectorAll('a[data-tag-id]')]) {
    const tag = tagsById.get(anchor.getAttribute('data-tag-id') ?? '');
    const chip = doc.createElement('span');
    chip.className = 'orb-tag-ref';
    chip.setAttribute('data-tag-id', anchor.getAttribute('data-tag-id') ?? '');
    chip.textContent = `#${tag?.name ?? anchor.textContent?.replace(/^#/, '') ?? 'tag'}`;
    anchor.replaceWith(chip);
  }
  // Team chips: the team's CURRENT name (renames update everywhere).
  const teamsById = new Map((teams ?? []).map((team) => [team.id, team]));
  for (const anchor of [...doc.querySelectorAll('a[data-all]')]) {
    const chip = doc.createElement('span');
    chip.className = 'orb-all-ref';
    chip.textContent = '@All';
    anchor.replaceWith(chip);
  }
  // A mention names a team. A person's reads and clicks as that person.
  const people = new Map((members ?? []).map((m) => [m.person_id, m]));
  for (const anchor of [...doc.querySelectorAll('a[data-team-id]')]) {
    const id = anchor.getAttribute('data-team-id') ?? '';
    const label = anchor.textContent?.replace(/^@/, '');
    const member = people.get(id);
    const team = teamsById.get(id);
    const chip = doc.createElement('span');
    if (member) {
      chip.className = 'orb-mention';
      chip.setAttribute('data-user-id', member.user_id);
      chip.textContent = `@${member.display_name ?? member.email?.split('@')[0] ?? label ?? 'member'}`;
    } else if (team || !teams) {
      chip.className = 'orb-mention orb-team-ref';
      chip.setAttribute('data-team-id', id);
      chip.textContent = `@${team?.name ?? label ?? 'team'}`;
    } else {
      // Someone no longer here: the name as written, nowhere to click.
      chip.className = 'orb-mention';
      chip.textContent = `@${label ?? 'member'}`;
    }
    anchor.replaceWith(chip);
  }
}
