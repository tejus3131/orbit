// The installed app's title bar wears the page's background (ADR-0043). The
// colour is written out in two places that cannot import each other.
import { readFileSync } from 'node:fs';
import { afterEach, expect, test } from 'vitest';

import { brand } from './brand';
import { NO_FLASH_SCRIPT } from './no-flash-script';
import { applyTheme } from './theme';

const bar = () => document.querySelector('meta[name=theme-color]')?.getAttribute('content');
afterEach(() => {
  document.head.innerHTML = '';
  document.documentElement.removeAttribute('style');
  document.documentElement.className = '';
  document.cookie = 'ob_theme=; max-age=0';
});

test('the title bar follows the theme, before the first paint and after a switch', () => {
  document.head.innerHTML = '<meta name="theme-color" content="">';
  const colours = { dark: brand.themeColor, light: brand.themeColorLight };
  for (const theme of ['dark', 'light'] as const) {
    document.cookie = `ob_theme=${theme}`;
    new Function(NO_FLASH_SCRIPT)();
    expect(bar()).toBe(colours[theme]);
  }
  for (const theme of ['dark', 'light'] as const) {
    applyTheme(theme);
    expect(bar()).toBe(colours[theme]);
  }
  const offline = readFileSync('public/offline.html', 'utf8');
  expect(offline).toContain(brand.themeColor);
  expect(offline).toContain(brand.themeColorLight);
});
