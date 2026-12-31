// The brand asset generator: every raster asset Orbit ships is derived
// here from brand/orbit-logo.svg — the one committed master (the
// guidelines' "don't recolor or redraw the approved asset" rule made
// mechanical: nobody redraws, the generator renders).
//
// Outputs (all committed — regeneration is manual until the generator
// is wired into the build; run: node scripts/generate-assets.mjs):
//   public/favicon.ico            16/32/48, PNG-compressed ICO
//   public/icons/icon-{192,512}.png      transparent PWA icons
//   public/icons/maskable-512.png        dark bg, emblem in safe zone
//   public/icons/apple-touch-icon.png    180, opaque
//   public/icons/email.png        72, transparent, the logo in emails
//   public/og.png + public/og/<page>.png 1200×630 card per public page
//   public/og-1280x640.png              2:1 wide card (GitHub social preview)
//
// One OG card per page, no theme variants: link-preview crawlers send no
// cookie and no color-scheme, so a URL can only ever advertise one
// image. The card carries its own brand background and reads on both
// light and dark feeds.
//
// Node ≥ 23.6 (type-stripping on by default; on 22.x pass
// --experimental-strip-types) — the script imports src/lib/brand.ts
// directly so the brand strings stay single-source.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import sharp from 'sharp';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOGO = path.join(ROOT, 'brand', 'orbit-logo.svg');
const FONT_DIR = path.join(ROOT, 'node_modules', '@fontsource', 'inter', 'files');

import { brand } from '../src/lib/brand.ts';
import { parsePost } from '../vite-blog-plugin.ts';

// ── palette: the product's own dark tokens ─────────────────────────────
// Read from src/styles/tokens.css (the `.dark` block) so a token change
// re-skins the cards on the next build — no second copy of the values.
// OKLCH → sRGB hex is converted here (resvg has no OKLCH).
function oklchToHex(css) {
  const [L, C, h] = css
    .match(/oklch\(([^)]+)\)/)[1]
    .split(/\s+/)
    .map(Number);
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return (
    '#' +
    lin
      .map((v) => {
        const c = Math.min(1, Math.max(0, v));
        const g = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
        return Math.round(g * 255)
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
  );
}

const tokensCss = readFileSync(path.join(ROOT, 'src', 'styles', 'tokens.css'), 'utf8')
  // The neutrals are tinted by the hue variable; 95 is the default.
  .replaceAll('var(--orb-hue)', '95');
const darkBlock = tokensCss.slice(tokensCss.indexOf('.dark {'));
const token = (name) => {
  const pattern = new RegExp(`--orb-${name}:\\s*(oklch\\([^)]+\\))`);
  // The accent is the same in both modes and lives in :root.
  const m = darkBlock.match(pattern) ?? tokensCss.match(pattern);
  if (!m) throw new Error(`token --orb-${name} not found in the .dark block of tokens.css`);
  return oklchToHex(m[1]);
};
const CARD = {
  bg: token('bg'),
  bg2: token('bg-2'),
  surface: token('surface'),
  line: token('line'),
  text: token('text'),
  text2: token('text-2'),
  accent: token('accent'),
};

// ── the public pages (path → card text). New public page = one entry
//    here + `pnpm build` (the blog flow later: posts generate their own
//    entries from frontmatter at build time). ──
const PAGES = [
  {
    path: '/',
    title: brand.tagline,
    lines: ['A shared workspace', 'for people and', 'AI agents'],
    size: 60,
    chips: ['Boards', 'Chat', 'AI agents'],
  },
  {
    path: '/contact',
    title: 'Talk to the Orbit team',
    lines: ['Talk to the', 'Orbit team'],
    description: 'Support, privacy, and security reports.',
    chips: ['Contact'],
  },
  {
    path: '/privacy',
    title: 'Privacy policy',
    description: 'What Orbit collects and why, in plain language.',
    chips: ['Legal'],
  },
  {
    path: '/terms',
    title: 'Terms of service',
    description: 'The agreement between you and Orbit.',
    chips: ['Legal'],
  },
  {
    path: '/docs/mcp',
    title: 'Connect your AI agent to Orbit',
    lines: ['Connect your AI', 'agent to Orbit'],
    description: 'Let agents work on your boards.',
    chips: ['Docs', 'MCP server'],
  },
];

// One card per blog post, from its frontmatter.
for (const file of readdirSync(path.join(ROOT, 'content', 'blog'))) {
  if (!file.endsWith('.md')) continue;
  const { meta } = parsePost(readFileSync(path.join(ROOT, 'content', 'blog', file), 'utf8'), file);
  PAGES.push({
    path: `/blog/${file.slice(0, -'.md'.length)}`,
    title: meta.title,
    description: meta.description,
    chips: ['Blog'],
  });
}

// ── primitives ──────────────────────────────────────────────────────────

/** The emblem, trimmed to content, as a square transparent PNG buffer. */
async function emblemSquare(size) {
  const { data, info } = await sharp(LOGO, { density: 300 })
    .png()
    .trim()
    .toBuffer({ resolveWithObject: true });
  const side = Math.max(info.width, info.height);
  const pad = Math.round(side * 0.08);
  const canvas = side + pad * 2;
  const padded = await sharp({
    create: {
      width: canvas,
      height: canvas,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: data, gravity: 'center' }])
    .png()
    .toBuffer();
  return sharp(padded).resize(size, size).png().toBuffer();
}

/** The emblem with the blue "something new" dot, for the browser tab. The
 *  dot is cut out of the mark, so it reads on light and dark tab bars. */
async function emblemWithDot(size) {
  const dot = (r, fill) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size * 0.8}" cy="${size * 0.2}" r="${size * r}" fill="${fill}"/></svg>`,
    );
  return sharp(await emblemSquare(size))
    .composite([{ input: dot(0.26, '#000'), blend: 'dest-out' }, { input: dot(0.2, '#2f83e4') }])
    .png()
    .toBuffer();
}

/** The emblem at `fraction` of a solid `bg` square (maskable safe zone). */
async function emblemOnBg(size, bg, fraction) {
  const mark = await emblemSquare(1024);
  const canvas = Math.round(1024 / fraction);
  const padded = await sharp({
    create: { width: canvas, height: canvas, channels: 4, background: bg },
  })
    .composite([{ input: mark, gravity: 'center' }])
    .png()
    .toBuffer();
  return sharp(padded).resize(size, size).png().toBuffer();
}

/** PNG-compressed ICO wrapping the given square PNGs (16/32/48). */
async function faviconIco() {
  const sizes = [16, 32, 48];
  const pngs = await Promise.all(sizes.map((s) => emblemSquare(s)));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(sizes.length, 4);
  const entries = [];
  let offset = 6 + 16 * sizes.length;
  sizes.forEach((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s;
    e[1] = s;
    e.writeUInt16LE(1, 4); // PNG data
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(pngs[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += pngs[i].length;
    entries.push(e);
  });
  return Buffer.concat([header, ...entries, ...pngs]);
}

const FONTS = [400, 600].map((weight) => ({
  name: 'Inter',
  data: readFileSync(path.join(FONT_DIR, `inter-latin-${weight}-normal.woff`)),
  weight,
  style: 'normal',
}));

const W = 1200;
const H = 630;
const PAD = 72; // outer margin (9 × the 8px grid)
const EMBLEM = 420;

/** The card backdrop: soft diagonal wash + a glow behind the big emblem.
 *  Opaque by construction (a transparent card renders black/white
 *  depending on the platform). */
function backdrop(w, h, emblemCx, glowR) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <defs>
        <linearGradient id="wash" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${CARD.bg}"/>
          <stop offset="1" stop-color="${CARD.bg2}"/>
        </linearGradient>
        <radialGradient id="glow" cx="${emblemCx}" cy="${h / 2}" r="${glowR}" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="${CARD.accent}" stop-opacity="0.32"/>
          <stop offset="1" stop-color="${CARD.accent}" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="${w}" height="${h}" fill="url(#wash)"/>
      <rect width="${w}" height="${h}" fill="url(#glow)"/>
    </svg>`,
  );
}

const text = (style, children) => ({
  type: 'div',
  props: { style: { display: 'flex', ...style }, children },
});

/** The OG card at any size (default 1200×630): backdrop, satori text
 *  column, emblems. Vertical dimensions track the height, the text
 *  column widens with the canvas so the emblem gap stays constant. */
async function ogCard(page, w = W, h = H) {
  const sy = h / H;
  const pad = Math.round(PAD * sy);
  const emblem = Math.round(EMBLEM * sy);
  const smallEmblem = Math.round(56 * sy);
  const emblemLeft = w - pad - emblem + Math.round(24 * (w / W));
  const emblemCx = emblemLeft + emblem / 2;
  const wordmark = Math.round(56 * sy);
  const lines = page.lines ?? [page.title];
  const svg = await satori(
    text(
      {
        width: w,
        height: h,
        boxSizing: 'border-box',
        padding: pad,
        flexDirection: 'column',
        justifyContent: 'space-between',
      },
      [
        // Top: wordmark (the small emblem composites into the left 56px).
        text({ paddingLeft: smallEmblem + 20, height: wordmark, alignItems: 'center' }, [
          text({ fontSize: Math.round(34 * sy), fontWeight: 600, color: CARD.text }, brand.name),
        ]),
        // Middle: title + description, centered in the space between the
        // wordmark and the chips, so the gaps above and below match.
        text({ flexDirection: 'column', width: 680 + (w - W) }, [
          ...lines.map((line) =>
            text(
              {
                fontSize: Math.round((page.size ?? 68) * sy),
                fontWeight: 600,
                lineHeight: 1.08,
                letterSpacing: '-0.03em',
                color: CARD.text,
              },
              line,
            ),
          ),
          ...(page.description
            ? [
                text(
                  {
                    marginTop: Math.round(24 * sy),
                    fontSize: Math.round(32 * sy),
                    lineHeight: 1.4,
                    color: CARD.text2,
                  },
                  page.description,
                ),
              ]
            : []),
        ]),
        // Bottom: chips.
        text(
          { gap: 12, height: Math.round(52 * sy) },
          page.chips.map((chip) =>
            text(
              {
                alignItems: 'center',
                fontSize: Math.round(24 * sy),
                fontWeight: 600,
                color: CARD.text2,
                padding: '0 24px',
                borderRadius: 999,
                backgroundColor: CARD.bg2,
                border: `1px solid ${CARD.line}`,
              },
              chip,
            ),
          ),
        ),
      ],
    ),
    { width: w, height: h, fonts: FONTS },
  );
  const textLayer = new Resvg(svg, { fitTo: { mode: 'width', value: w } }).render().asPng();
  const big = await emblemSquare(emblem);
  const small = await emblemSquare(smallEmblem);
  return sharp(backdrop(w, h, emblemCx, Math.round(340 * sy)))
    .composite([
      { input: big, top: Math.round((h - emblem) / 2), left: emblemLeft },
      { input: small, top: pad, left: pad },
      { input: textLayer, top: 0, left: 0 },
    ])
    .flatten({ background: CARD.bg })
    .png()
    .toBuffer();
}

// ── run ─────────────────────────────────────────────────────────────────

mkdirSync(path.join(ROOT, 'public', 'icons'), { recursive: true });
mkdirSync(path.join(ROOT, 'public', 'og'), { recursive: true });

// Icons that cannot be transparent sit on the dark surface: butter on
// white or on butter would not read at home-screen size.
const ICON_BG = CARD.surface;

writeFileSync(path.join(ROOT, 'public', 'favicon.ico'), await faviconIco());
for (const size of [192, 512]) {
  writeFileSync(path.join(ROOT, 'public', 'icons', `icon-${size}.png`), await emblemSquare(size));
}
writeFileSync(path.join(ROOT, 'public', 'icons', 'tab-new.png'), await emblemWithDot(64));
// Emails show it at 24 px; twice and more for sharp screens.
writeFileSync(path.join(ROOT, 'public', 'icons', 'email.png'), await emblemSquare(72));
writeFileSync(
  path.join(ROOT, 'public', 'icons', 'maskable-512.png'),
  await emblemOnBg(512, ICON_BG, 0.66),
);
writeFileSync(
  path.join(ROOT, 'public', 'icons', 'apple-touch-icon.png'),
  await emblemOnBg(180, ICON_BG, 0.8),
);

for (const page of PAGES) {
  const file = page.path === '/' ? 'og.png' : `og${page.path}.png`;
  const out = path.join(ROOT, 'public', file);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, await ogCard(page));
}

// The 2:1 wide card (1280×640): GitHub's recommended social-preview size,
// rendered from the home page card. One card — the repo preview is a
// single surface, unlike the per-page 1200×630 set.
writeFileSync(path.join(ROOT, 'public', 'og-1280x640.png'), await ogCard(PAGES[0], 1280, 640));

console.log(
  `generate-assets: favicon.ico + 5 icons + ${PAGES.length} OG cards + og-1280x640.png written`,
);
