// "Where am I": the trail the top bar always shows (ADR-0036). Pure: it reads
// the address and the names the frame already holds, and never fetches.
import { ACCOUNT_SECTIONS, HOME, peoplePath, tagsPath, workspacePath } from './addresses';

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
  names: { workspace?: string | null; board?: string | null },
): Crumb[] {
  const [, kind, id, section, leaf] = pathname.split('/');
  const trail: Crumb[] = [];
  const last = () => {
    const tail = trail.at(-1);
    if (tail) tail.href = null;
    return trail;
  };
  if (kind === 'home') {
    trail.push({ label: 'Home', href: HOME });
    if (id && (ACCOUNT_SECTIONS as readonly string[]).includes(id)) {
      trail.push({ label: SECTION_LABELS[id]!, href: `${HOME}/${id}` });
      if (id === 'agents' && section) trail.push({ label: 'Connection', href: null });
    }
    return last();
  }
  if (kind === 'search') return [{ label: 'Search', href: null }];
  if (kind !== 'w' || !id) return [];
  trail.push({ label: names.workspace || 'Workspace', href: workspacePath(id) });
  if (section === 'people') trail.push({ label: 'People', href: peoplePath(id) });
  else if (section === 'settings') trail.push({ label: 'Settings', href: null });
  else if (section === 'tags') {
    trail.push({ label: 'Tags', href: tagsPath(id) });
    if (leaf) trail.push({ label: 'Tag', href: null });
  } else if (section === 'b') trail.push({ label: names.board || 'Board', href: null });
  else if (section === 't' || section === 'p') {
    trail.push({ label: 'People', href: peoplePath(id) });
    trail.push({ label: section === 't' ? 'Team' : 'Person', href: null });
  }
  return last();
}
