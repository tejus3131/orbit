import { afterEach, describe, expect, it } from 'vitest';

import { installHistory } from './history';
import { installViewMemory } from './view-memory';

const frames = async () => {
  for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
};

describe('view memory', () => {
  let forget = () => {};
  afterEach(() => {
    forget();
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  it('puts each area back on the entry it was left on', async () => {
    installHistory();
    window.history.replaceState(null, '', '/b/one');
    document.body.innerHTML = '<div data-scroll-area="board"></div>';
    const area = document.querySelector<HTMLElement>('div')!;
    forget = installViewMemory();
    area.scrollTop = 120;
    // Never scrolled by an event here: leaving the entry still records it.
    window.history.pushState(null, '', '/b/one?card=a');
    area.scrollTop = 0;
    window.history.back();
    await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    await frames();
    expect(area.scrollTop).toBe(120);
  });
});
