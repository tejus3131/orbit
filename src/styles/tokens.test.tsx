// The contrast promises of ADR-0043, checked against the real token file and
// not against a copy of its numbers.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync('src/styles/tokens.css', 'utf8');
const HUE = Number(css.match(/--orb-hue: (\d+);/)![1]);
const block = (selector: string) => {
  const start = css.indexOf(`\n${selector} {`);
  return css.slice(start, css.indexOf('\n}', start + 1));
};
const LIGHT = block(':root,\n.light');
const DARK = block('.dark');

type Color = [number, number, number];

function token(source: string, name: string): Color {
  const found = source.match(
    new RegExp(`--orb-${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+|var\\(--orb-hue\\))\\)`),
  );
  if (!found) throw new Error(`no --orb-${name} token`);
  return [Number(found[1]), Number(found[2]), found[3]!.startsWith('var') ? HUE : Number(found[3])];
}

/** oklch to linear sRGB. */
function linearRgb([l, c, h]: Color): Color {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
}

function luminance(color: Color): number {
  const [r, g, b] = linearRgb(color).map((v) => Math.min(1, Math.max(0, v)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: Color, b: Color): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

const SURFACES = ['bg', 'surface', 'bg-1', 'bg-2', 'sel'];
/** Only dark steps these; light uses `surface`. */
const RAISED = ['surface-2', 'surface-3'];

it('keeps text at 4.5:1 and accent edges at 3:1', () => {
  const failing: string[] = [];
  const check = (what: string, a: Color, b: Color, floor = 4.5) => {
    const ratio = contrast(a, b);
    if (ratio < floor) failing.push(`${what}: ${ratio.toFixed(2)}`);
  };
  for (const fill of ['accent', 'accent-hover', 'accent-pressed']) {
    check(`text on ${fill}`, token(css, 'on-accent'), token(css, fill));
  }
  for (const [mode, source] of [
    ['light', LIGHT],
    ['dark', DARK],
  ] as const) {
    for (const surface of mode === 'dark' ? [...SURFACES, ...RAISED] : SURFACES) {
      const ground = token(source, surface);
      for (const name of ['text', 'text-2', 'text-3', 'danger', 'warning', 'success', 'info']) {
        check(`${mode} ${name} on ${surface}`, token(source, name), ground);
      }
      check(`${mode} accent-text on ${surface}`, token(css, `accent-text-${mode}`), ground);
      check(`${mode} accent-strong on ${surface}`, token(css, `accent-strong-${mode}`), ground, 3);
    }
    for (const name of ['danger', 'warning', 'success', 'info']) {
      check(`${mode} ${name} on its tint`, token(source, name), token(source, `${name}-tint`));
    }
    check(`${mode} text on danger-solid`, token(LIGHT, 'on-solid'), token(source, 'danger-solid'));
  }
  expect(failing).toEqual([]);
});
