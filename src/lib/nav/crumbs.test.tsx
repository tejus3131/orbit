import { describe, expect, it } from 'vitest';

import { crumbsOf } from './crumbs';

const names = { workspace: 'Acme', board: 'Roadmap', page: 'Ada' };
const labels = (path: string) => crumbsOf(path, names).map((c) => c.label);

describe('the trail in the top bar', () => {
  it.each([
    ['/home', ['Home']],
    ['/home/notifications', ['Home', 'Notifications']],
    ['/home/agents/tok', ['Home', 'Agents', 'Ada']],
    ['/w/1', ['Acme']],
    ['/w/1/people', ['Acme', 'People']],
    ['/w/1/tags/9', ['Acme', 'Tags', 'Ada']],
    ['/w/1/b/2', ['Acme', 'Roadmap']],
    ['/w/1/t/3', ['Acme', 'Teams', 'Ada']],
    ['/w/1/p/4', ['Acme', 'People', 'Ada']],
    ['/search', ['Search']],
    ['/', []],
  ])('%s', (path, expected) => {
    expect(labels(path)).toEqual(expected);
  });

  it('ends at the list, as a link, until the name is known', () => {
    const trail = crumbsOf('/w/1/p/4', { workspace: 'Acme' });
    expect(trail).toEqual([
      { label: 'Acme', href: '/w/1' },
      { label: 'People', href: '/w/1/people' },
    ]);
  });

  it('leads from a team to the list of teams', () => {
    expect(crumbsOf('/w/1/t/3', names)[1]?.href).toBe('/w/1/people?tab=teams');
  });

  it('never links the page you are on', () => {
    expect(crumbsOf('/w/1/b/2', names).at(-1)?.href).toBeNull();
    expect(crumbsOf('/w/1/b/2', names)[0]?.href).toBe('/w/1');
  });
});
