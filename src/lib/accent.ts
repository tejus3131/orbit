// The theme engine (ADR-0035): one hue in, the accent roles out. Pure, so
// the server and the browser can share it. The neutrals need no code — the
// token file tints them from --orb-hue — but the accent does: CSS cannot cap
// chroma to what a screen can show, and clipping would shift the hue.

export const DEFAULT_HUE = 95;

export const HUE_PRESETS = [
  { name: 'Butter', hue: DEFAULT_HUE },
  { name: 'Peach', hue: 55 },
  { name: 'Coral', hue: 28 },
  { name: 'Rose', hue: 0 },
  { name: 'Lavender', hue: 300 },
  { name: 'Sky', hue: 235 },
  { name: 'Sage', hue: 135 },
  { name: 'Mint', hue: 170 },
] as const;

type Oklch = readonly [l: number, c: number, h: number];

/** The brand's butter (#F4D249), which the formula only approximates. */
const BUTTER: Oklch = [0.8691, 0.1541, DEFAULT_HUE];

/** Linear sRGB, unclamped, so a value outside 0–1 means "out of gamut". */
export function linearRgb([l, c, h]: Oklch): [number, number, number] {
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

function inGamut(color: Oklch): boolean {
  return linearRgb(color).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
}

/** The most chroma up to `wanted` a screen can show at this lightness. */
function capped(l: number, wanted: number, h: number): Oklch {
  if (inGamut([l, wanted, h])) return [l, wanted, h];
  let low = 0;
  let high = wanted;
  for (let i = 0; i < 24; i += 1) {
    const mid = (low + high) / 2;
    if (inGamut([l, mid, h])) low = mid;
    else high = mid;
  }
  return [l, low, h];
}

/** The lightest fill between .885 and .80 that holds a full chroma of .14. */
function fillFor(hue: number): Oklch {
  if (hue === DEFAULT_HUE) return BUTTER;
  for (let step = 885; step >= 800; step -= 1) {
    if (inGamut([step / 1000, 0.14, hue])) return [step / 1000, 0.14, hue];
  }
  return capped(0.8, 0.14, hue);
}

/** A stored or typed hue, always a whole number of degrees from 0 to 359. */
export function normalizeHue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_HUE;
  return ((Math.round(value) % 360) + 360) % 360;
}

export function accentColors(hue: number) {
  const h = normalizeHue(hue);
  const fill = fillFor(h);
  const darker = (by: number) => capped(fill[0] - by, fill[1], h);
  return {
    accent: fill,
    'accent-hover': darker(0.035),
    'accent-pressed': darker(0.07),
    'on-accent': capped(0.22, 0.04, h),
    'accent-strong-light': capped(0.59, 0.14, h),
    'accent-strong-dark': capped(0.8, 0.14, h),
    'accent-text-light': capped(0.48, 0.12, h),
    'accent-text-dark': capped(0.85, 0.12, h),
  };
}

function css([l, c, h]: Oklch): string {
  // Rounded down, so rounding never pushes a capped chroma out of gamut.
  return `oklch(${+l.toFixed(4)} ${Math.floor(c * 10000 + 1e-6) / 10000} ${h})`;
}

/** Every custom property a hue decides. Light and dark are both included,
 *  so switching mode stays pure CSS. */
export function themeVars(hue: number): Record<string, string> {
  const vars: Record<string, string> = { '--orb-hue': String(normalizeHue(hue)) };
  for (const [name, color] of Object.entries(accentColors(hue))) {
    vars[`--orb-${name}`] = css(color);
  }
  return vars;
}

/** Re-theme an element (normally <html>) without a re-render or a fetch. */
export function applyAccent(hue: number, element: HTMLElement): void {
  for (const [name, value] of Object.entries(themeVars(hue))) {
    element.style.setProperty(name, value);
  }
}

export function clearAccent(element: HTMLElement): void {
  for (const name of Object.keys(themeVars(DEFAULT_HUE))) element.style.removeProperty(name);
}
