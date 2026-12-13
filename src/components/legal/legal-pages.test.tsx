// The contents list is written by hand beside each policy's sections: a
// renamed, added or removed section must not leave it behind.
import { render } from '@solidjs/web';
import { expect, test } from 'vitest';

import PrivacyPolicy from '../../routes/privacy';
import Terms from '../../routes/terms';

test.each([
  ['terms', Terms],
  ['privacy', PrivacyPolicy],
])('%s: the contents list matches the sections', (_name, Page) => {
  const host = document.createElement('div');
  const dispose = render(() => <Page />, host);
  const links = [...host.querySelectorAll('nav[aria-label="On this page"] a')];
  const headings = [...host.querySelectorAll('section > h2')];
  expect(links.length).toBeGreaterThan(0);
  expect(headings.map((h) => h.textContent)).toEqual(
    links.map((a, i) => `${i + 1}. ${a.textContent}`),
  );
  expect(links.map((a) => a.getAttribute('href'))).toEqual(
    headings.map((h) => `#${h.parentElement!.id}`),
  );
  dispose();
});
