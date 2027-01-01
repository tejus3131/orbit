// Where the in-app back arrow goes when there is no Orbit page behind: one
// level up, never off Orbit.
import { HOME, channelsPath, peoplePath, tagsPath, teamsPath, workspacePath } from './addresses';
import { panelOf, withoutPanel } from './panel';

export function parentOf(pathname: string, search: string, workspaceId: string | null) {
  if (panelOf(pathname, search)) return withoutPanel(pathname, search);
  const workspace = workspaceId ? workspacePath(workspaceId) : HOME;
  if (pathname === HOME) return null;
  if (pathname.startsWith('/home/agents/')) return `${HOME}/agents`;
  if (pathname.startsWith('/home/')) return HOME;
  const [, kind, id, section, leaf] = pathname.split('/');
  if (kind === 'w' && id) {
    if (section === 'tags' && leaf) return tagsPath(id);
    if (section === 'c') return channelsPath(id);
    if ((section === 'b' || section === 'p' || section === 't') && leaf) {
      if (section === 'b') return workspacePath(id);
      return section === 't' ? teamsPath(id) : peoplePath(id);
    }
    return section ? workspacePath(id) : HOME;
  }
  if (kind === 'b') return workspace;
  if (kind === 't' && workspaceId) return teamsPath(workspaceId);
  if (kind === 't' || kind === 'p') return workspaceId ? peoplePath(workspaceId) : HOME;
  return HOME;
}
