import { afterEach, expect, it } from 'vitest';

import { leadsAway } from './leaving';

afterEach(() => {
  document.body.innerHTML = '';
});
const HERE = 'http://localhost:3000/home?a=1';
function press(link: string, init: MouseEventInit = {}): boolean {
  document.body.innerHTML = `<a ${link}><b>go</b></a>`;
  let answer = false;
  document.addEventListener('click', (event) => (answer = leadsAway(event, HERE)), { once: true });
  document.querySelector('b')!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
  return answer;
}

it.each([
  ['another page', 'href="http://localhost:3000/search"', {}, true],
  ['the same page', 'href="http://localhost:3000/home?a=1#x"', {}, false],
  ['another site', 'href="https://example.com/"', {}, false],
  ['a new tab', 'href="http://localhost:3000/search" target="_blank"', {}, false],
  ['a new tab by key', 'href="http://localhost:3000/search"', { metaKey: true }, false],
  ['a download', 'href="http://localhost:3000/file" download', {}, false],
] as const)('%s', (_name, link, init, expected) => {
  expect(press(link, init)).toBe(expected);
});
