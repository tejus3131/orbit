// The contrast promises of ADR-0035, checked against the real token file at
// every hue — not against a copy of its numbers.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_HUE,
  accentColors,
  applyAccent,
  clearAccent,
  linearRgb,
  normalizeHue,
  themeVars,
} from './accent';

const css = readFileSync('src/styles/tokens.css', 'utf8');
const block = (selector: string) => {
  const start = css.indexOf(`\n${selector} {`);
  return css.slice(start, css.indexOf('\n}', start + 1));
};
const LIGHT = block(':root,\n.light');
const DARK = block('.dark');

type Color = [number, number, number];

function token(source: string, name: string, hue: number): Color {
  const found = source.match(
    new RegExp(`--orb-${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+|var\\(--orb-hue\\))\\)`),
  );
  if (!found) throw new Error(`no --orb-${name} token`);
  return [Number(found[1]), Number(found[2]), found[3]!.startsWith('var') ? hue : Number(found[3])];
}

function luminance(color: readonly [number, number, number]): number {
  const [r, g, b] = linearRgb(color).map((v) => Math.min(1, Math.max(0, v)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: Color | readonly [number, number, number], b: Color): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

const SURFACES = ['bg', 'surface', 'bg-1', 'bg-2', 'sel'];
/** Only dark steps these; light uses `surface`. */
const RAISED = ['surface-2', 'surface-3'];

/** The worst ratio of each promise across all hues. */
function worstCases() {
  const worst = new Map<string, number>();
  const note = (key: string, ratio: number) => {
    worst.set(key, Math.min(worst.get(key) ?? Infinity, ratio));
  };
  for (let hue = 0; hue < 360; hue += 1) {
    const accent = accentColors(hue);
    for (const fill of ['accent', 'accent-hover', 'accent-pressed'] as const) {
      note('text on the accent fill', contrast(accent['on-accent'], [...accent[fill]]));
    }
    for (const [mode, source] of [
      ['light', LIGHT],
      ['dark', DARK],
    ] as const) {
      for (const surface of mode === 'dark' ? [...SURFACES, ...RAISED] : SURFACES) {
        const ground = token(source, surface, hue);
        for (const name of ['text', 'text-2', 'text-3']) {
          note(`${mode} ${name}`, contrast(token(source, name, hue), ground));
        }
        for (const name of ['danger', 'warning', 'success', 'info']) {
          note(`${mode} ${name}`, contrast(token(source, name, hue), ground));
          note(
            `${mode} ${name} on its tint`,
            contrast(token(source, name, hue), token(source, `${name}-tint`, hue)),
          );
        }
        note(`${mode} accent-text`, contrast(accent[`accent-text-${mode}`], ground));
        note(`${mode} accent-strong edge`, contrast(accent[`accent-strong-${mode}`], ground));
      }
      note(
        `${mode} text on danger-solid`,
        contrast(token(LIGHT, 'on-solid', hue), token(source, 'danger-solid', hue)),
      );
    }
  }
  return worst;
}

describe('the generated theme', () => {
  it('keeps text at 4.5:1 and accent edges at 3:1 for every hue', () => {
    const failing = [...worstCases()].filter(
      ([key, ratio]) => ratio < (key.endsWith('edge') ? 3 : 4.5),
    );
    expect(failing).toEqual([]);
  });

  it('ships butter in the token file exactly as the engine generates it', () => {
    for (const [name, value] of Object.entries(themeVars(DEFAULT_HUE))) {
      expect(css).toContain(`${name}: ${value};`);
    }
  });

  it('wraps any stored value into a whole hue', () => {
    expect([normalizeHue(370), normalizeHue(-1), normalizeHue(12.6)]).toEqual([10, 359, 13]);
    expect(normalizeHue('red; }')).toBe(DEFAULT_HUE);
  });

  it('re-themes an element and puts it back', () => {
    const element = document.createElement('div');
    applyAccent(235, element);
    expect(element.style.getPropertyValue('--orb-hue')).toBe('235');
    expect(element.style.getPropertyValue('--orb-accent')).toBe(themeVars(235)['--orb-accent']);
    clearAccent(element);
    expect(element.getAttribute('style')).toBe('');
  });
});
