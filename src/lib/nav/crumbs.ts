// "Where am I": the trail the top bar always shows (ADR-0036). Pure: it reads
// the address and the names the frame already holds, and never fetches.
import {
  ACCOUNT_SECTIONS,
  HOME,
  channelsPath,
  peoplePath,
  tagsPath,
  teamsPath,
  workspacePath,
} from './addresses';

export type Crumb = { label: string; href: string | null };

const SECTION_LABELS: Record<string, string> = {
  profile: 'Profile',
  notifications: 'Notifications',
  appearance: 'Appearance',
  security: 'Security',
  agents: 'Agents',
  data: 'Your data',
};

export function crumbsOf(
  pathname: string,
  names: {
    workspace?: string | null;
    board?: string | null;
    /** The person, team, tag, conversation or connection the page shows, once known. */
    page?: string | null;
  },
): Crumb[] {
  const [, kind, id, section, leaf] = pathname.split('/');
  const trail: Crumb[] = [];
  const last = () => {
    const tail = trail.at(-1);
    if (tail) tail.href = null;
    return trail;
  };
  /** The thing itself, by its name. Until that is known the trail ends at the
   *  list it is in, as a link: a word like "Person" says nothing. */
  const named = () => {
    if (names.page) trail.push({ label: names.page, href: null });
    return trail;
  };
  if (kind === 'home') {
    trail.push({ label: 'Home', href: HOME });
    if (id && (ACCOUNT_SECTIONS as readonly string[]).includes(id)) {
      trail.push({ label: SECTION_LABELS[id]!, href: `${HOME}/${id}` });
      if (id === 'agents' && section) return named();
    }
    return last();
  }
  if (kind === 'search') return [{ label: 'Search', href: null }];
  if (kind !== 'w' || !id) return [];
  trail.push({ label: names.workspace || 'Workspace', href: workspacePath(id) });
  if (section === 'people') trail.push({ label: 'People', href: peoplePath(id) });
  else if (section === 'channels') trail.push({ label: 'Channels', href: channelsPath(id) });
  else if (section === 'c') {
    if (names.page?.startsWith('#')) trail.push({ label: 'Channels', href: channelsPath(id) });
    return named();
  } else if (section === 'settings') trail.push({ label: 'Settings', href: null });
  else if (section === 'tags') {
    trail.push({ label: 'Tags', href: tagsPath(id) });
    if (leaf) return named();
  } else if (section === 'b') trail.push({ label: names.board || 'Board', href: null });
  else if (section === 't') {
    trail.push({ label: 'Teams', href: teamsPath(id) });
    return named();
  } else if (section === 'p') {
    trail.push({ label: 'People', href: peoplePath(id) });
    return named();
  }
  return last();
}
