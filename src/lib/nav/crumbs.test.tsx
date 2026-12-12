import { describe, expect, it } from 'vitest';

import { crumbsOf } from './crumbs';

const names = { workspace: 'Acme', board: 'Roadmap' };
const labels = (path: string) => crumbsOf(path, names).map((c) => c.label);

describe('the trail in the top bar', () => {
  it.each([
    ['/home', ['Home']],
    ['/home/notifications', ['Home', 'Notifications']],
    ['/home/agents/tok', ['Home', 'Agents', 'Connection']],
    ['/w/1', ['Acme']],
    ['/w/1/people', ['Acme', 'People']],
    ['/w/1/tags/9', ['Acme', 'Tags', 'Tag']],
    ['/w/1/b/2', ['Acme', 'Roadmap']],
    ['/w/1/t/3', ['Acme', 'People', 'Team']],
    ['/w/1/p/4', ['Acme', 'People', 'Person']],
    ['/search', ['Search']],
    ['/', []],
  ])('%s', (path, expected) => {
    expect(labels(path)).toEqual(expected);
  });

  it('never links the page you are on', () => {
    expect(crumbsOf('/w/1/b/2', names).at(-1)?.href).toBeNull();
    expect(crumbsOf('/w/1/b/2', names)[0]?.href).toBe('/w/1');
  });
});
