// Draws the blog's pictures in Orbit's own colours: public/blog/<slug>.webp is
// a post's cover, other names are pictures inside a post. Each has a twin for
// the light theme, <name>-light.webp. Committed like the
// other generated art; run `node scripts/generate-blog-art.mjs` after a change.
//
// They are drawings, not screenshots, so they stay true when the app's layout
// changes. Show only what the product does (docs/product/brand-guidelines.md).
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const W = 1600;
const H = 840;
// The tokens of both themes (src/styles/tokens.css), as hex: resvg has no OKLCH.
// Butter is too light for text or thin lines on white, so light has a darker
// `accentText` and `accentLine`; `accent` stays the fill.
const THEMES = {
  dark: {
    sky: '#0a0a09',
    glow: '0.34',
    bg: '#0a0a09',
    bg2: '#161614',
    surface: '#1b1b19',
    line: '#32322f',
    text: '#eeeeec',
    text2: '#a5a5a1',
    text3: '#858581',
    accent: '#f0cb45',
    accentText: '#f0cb45',
    accentLine: '#f0cb45',
    onAccent: '#0a0a09',
    shadow: 'rgba(0,0,0,0.55)',
  },
  light: {
    sky: '#f8f7f4',
    glow: '0.5',
    bg: '#fefefd',
    bg2: '#f8f7f4',
    surface: '#fffffe',
    line: '#e4e3df',
    text: '#1c1b16',
    text2: '#575550',
    text3: '#696762',
    accent: '#f4d249',
    accentText: '#6f5c00',
    accentLine: '#947b00',
    onAccent: '#201a03',
    shadow: 'rgba(28,27,22,0.12)',
  },
};
// A picture is described once, with names for its colours; `paint` fills them in.
const C = Object.fromEntries(Object.keys(THEMES.dark).map((name) => [name, `{${name}}`]));
const paint = (text, theme) => text.replace(/\{(\w+)\}/g, (_, name) => THEMES[theme][name]);
const font = (weight) => ({
  name: 'Inter',
  weight,
  style: 'normal',
  data: readFileSync(
    path.join(ROOT, `node_modules/@fontsource/inter/files/inter-latin-${weight}-normal.woff`),
  ),
});
const FONTS = [font(400), font(600)];

const box = (style, ...children) => ({
  type: 'div',
  props: { style: { display: 'flex', ...style }, children },
});
const label = (text, size, color = C.text, weight = 400) =>
  box({ fontSize: size, color, fontWeight: weight }, text);
const panel = (style, ...children) =>
  box(
    {
      position: 'absolute',
      flexDirection: 'column',
      backgroundColor: C.surface,
      border: `2px solid ${C.line}`,
      borderRadius: 24,
      boxShadow: `0 40px 80px ${C.shadow}`,
      ...style,
    },
    ...children,
  );

/** Space, a warm glow and the rings everything here turns on. */
const sky = (cx, cy) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <radialGradient id="g" cx="${cx}" cy="${cy}" r="760" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${C.accent}" stop-opacity="${C.glow}"/>
      <stop offset="0.5" stop-color="${C.accent}" stop-opacity="0.09"/>
      <stop offset="1" stop-color="${C.accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="${C.sky}"/>
  <rect width="${W}" height="${H}" fill="url(#g)"/>
  <g fill="none" stroke="${C.accentLine}" transform="rotate(-18 ${cx} ${cy})">
    <ellipse cx="${cx}" cy="${cy}" rx="430" ry="190" stroke-opacity="0.5" stroke-width="3"/>
    <ellipse cx="${cx}" cy="${cy}" rx="640" ry="300" stroke-opacity="0.22" stroke-width="2"/>
    <ellipse cx="${cx}" cy="${cy}" rx="870" ry="420" stroke-opacity="0.12" stroke-width="2"/>
    <circle cx="${cx + 430}" cy="${cy}" r="11" fill="${C.accent}" stroke="none"/>
    <circle cx="${cx - 640}" cy="${cy}" r="8" fill="${C.accent}" fill-opacity="0.7" stroke="none"/>
  </g>
</svg>`;

async function draw(name, tree, { cx = W / 2, cy = H / 2, mark } = {}) {
  const layers = [];
  if (mark) {
    const input = await sharp(path.join(ROOT, 'brand/orbit-logo.svg'), { density: 300 })
      .trim()
      .resize(mark, mark, { fit: 'inside' })
      .png()
      .toBuffer();
    const size = await sharp(input).metadata();
    layers.push({
      input,
      left: Math.round(cx - size.width / 2),
      top: Math.round(cy - size.height / 2),
    });
  }
  const scene = JSON.stringify(box({ width: W, height: H, position: 'relative' }, ...tree));
  const folder = path.join(ROOT, 'public/blog');
  mkdirSync(folder, { recursive: true });
  for (const theme of Object.keys(THEMES)) {
    const svg = await satori(JSON.parse(paint(scene, theme)), {
      width: W,
      height: H,
      fonts: FONTS,
    });
    const file = theme === 'dark' ? `${name}.webp` : `${name}-${theme}.webp`;
    const { size } = await sharp(Buffer.from(paint(sky(cx, cy), theme)))
      .composite([...layers, { input: new Resvg(svg).render().asPng(), left: 0, top: 0 }])
      .webp({ quality: 86 })
      .toFile(path.join(folder, file));
    console.log(`${file} ${Math.round(size / 1024)} KB`);
  }
}

const line = (mark, text, color = C.text) =>
  box(
    { gap: 14, fontSize: 25, lineHeight: 1.5 },
    label(mark, 25, C.accentText, 600),
    label(text, 25, color),
  );

const card = (number, title, who, on = false) =>
  box(
    {
      flexDirection: 'column',
      gap: 16,
      padding: '20px 22px',
      borderRadius: 14,
      backgroundColor: C.bg2,
      border: `2px solid ${on ? C.accentLine : C.line}`,
    },
    label(title, 25),
    box(
      { justifyContent: 'space-between', alignItems: 'center' },
      label(number, 20, C.text3),
      box(
        {
          padding: '3px 12px',
          borderRadius: 99,
          backgroundColor: C.line,
          fontSize: 18,
          fontWeight: 600,
          color: C.text,
        },
        who,
      ),
    ),
  );

await draw(
  'connect-claude-code-to-orbit',
  [
    panel(
      { left: 110, top: 220, width: 600, paddingBottom: 14 },
      box(
        { gap: 12, padding: '22px 26px', borderBottom: `2px solid ${C.line}` },
        ...['#e0655c', '#e3b341', '#5fb878'].map((color) =>
          box({ width: 16, height: 16, borderRadius: 99, backgroundColor: color }),
        ),
      ),
      box(
        { flexDirection: 'column', gap: 14, padding: '30px 32px' },
        line('$', 'claude mcp add … orbit'),
        line('›', 'List my Orbit boards.'),
        box(
          { flexDirection: 'column', gap: 10, marginTop: 14, paddingLeft: 30 },
          label('You have 3 boards:', 25, C.text2),
          label('Launch', 25, C.text, 600),
          label('Website', 25, C.text, 600),
          label('Support', 25, C.text, 600),
        ),
      ),
    ),
    panel(
      { left: 1000, top: 165, width: 490, padding: 28, gap: 18 },
      box(
        { justifyContent: 'space-between' },
        label('Launch', 28, C.text, 600),
        label('In progress', 24, C.text3),
      ),
      card('#38', 'Fix the invite email', 'PN', true),
      box(
        {
          flexDirection: 'column',
          gap: 8,
          padding: '20px 22px',
          borderRadius: 14,
          backgroundColor: C.bg,
          border: `2px solid ${C.line}`,
        },
        label('Priya’s agent', 23, C.accentText, 600),
        label('Fixed on small screens.', 23, C.text2),
        label('Ready for you to check.', 23, C.text2),
      ),
      card('#39', 'Draft the welcome guide', 'PS'),
    ),
  ],
  { cx: 855, cy: 420, mark: 210 },
);

const COLUMNS = ['Read', 'Create', 'Update', 'Delete'];
const tick = (on) =>
  box(
    {
      width: 44,
      height: 44,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: on ? C.accent : C.bg2,
      border: `2px solid ${on ? C.accentLine : C.line}`,
    },
    on
      ? {
          type: 'svg',
          props: {
            width: 26,
            height: 26,
            viewBox: '0 0 24 24',
            children: {
              type: 'path',
              props: {
                d: 'M4 12.5 10 18 20 6.5',
                fill: 'none',
                stroke: C.onAccent,
                'stroke-width': 3.4,
              },
            },
          },
        }
      : '',
  );
const cells = (children) =>
  box({}, ...children.map((child) => box({ width: 170, justifyContent: 'center' }, child)));

await draw('connect-claude-code-to-orbit-access', [
  panel(
    { left: 230, top: 165, width: 1140, padding: '44px 48px 20px' },
    label('What may this agent do?', 40, C.text, 600),
    box(
      { justifyContent: 'space-between', marginTop: 34, paddingBottom: 20 },
      label('Workspace: Acme', 26, C.text2),
      cells(COLUMNS.map((name) => label(name, 26, C.text2, 600))),
    ),
    ...['Boards', 'Cards', 'Chat'].map((name) =>
      box(
        {
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '26px 0',
          borderTop: `2px solid ${C.line}`,
        },
        label(name, 32, C.text, 600),
        cells(COLUMNS.map((_, i) => tick(i === 0))),
      ),
    ),
  ),
]);

const pill = (text, on = false) =>
  box(
    {
      padding: '16px 24px',
      borderRadius: 12,
      fontSize: 25,
      fontWeight: 600,
      backgroundColor: on ? C.accent : C.bg2,
      color: on ? C.onAccent : C.text,
      border: `2px solid ${on ? C.accentLine : C.line}`,
    },
    text,
  );
const head = (title, note = '') =>
  box(
    { justifyContent: 'space-between', alignItems: 'center' },
    label(title, 28, C.text, 600),
    label(note, 23, C.text3),
  );
const stack = (gap, ...children) => box({ flexDirection: 'column', gap }, ...children);
const row = (gap, ...children) => box({ gap, alignItems: 'center' }, ...children);
const list = (name, count, left, ...children) =>
  panel(
    { left, top: 150, width: 295, height: 540, padding: 22, gap: 18 },
    head(name, count),
    ...children,
  );

await draw(
  'agent-factory-on-one-board',
  [
    list(
      'To do',
      '3',
      65,
      card('#44', 'Pick a demo date', 'MK'),
      card('#45', 'Shorten the intro', 'PN'),
      card('#46', 'Check old links', 'PN'),
    ),
    list(
      'In progress',
      '2',
      443,
      card('#38', 'Fix the invite email', 'Agent 1', true),
      card('#39', 'Write the guide', 'Agent 2', true),
    ),
    list('In review', '1', 821, card('#35', 'New price page', 'Needs you', true)),
    list('Done', '', 1199, card('#31', 'Sign in by passkey', 'PN')),
  ],
  { cx: 800, cy: 420 },
);

const step = (left, name, note, who, on) =>
  panel(
    { left, top: 290, width: 270, height: 260, padding: 30, gap: 16 },
    label(name, 34, C.text, 600),
    label(note, 25, C.text2),
    box({ flex: 1 }),
    label(who, 24, on ? C.accentText : C.text3, 600),
  );
await draw('agent-factory-on-one-board-flow', [
  step(70, 'To do', 'Ready to start', 'You write it', false),
  step(446, 'In progress', 'Claimed', 'An agent', true),
  step(822, 'In review', 'Checked, with proof', 'An agent', true),
  step(1198, 'Done', 'Off the board', 'You decide', false),
]);

const question = (left, top, width) =>
  panel(
    { left, top, width, padding: 40, gap: 26 },
    row(16, label('Priya’s agent', 27, C.accentText, 600), label('asks', 27, C.text3)),
    label('Keep the old price for current customers?', 36, C.text, 600),
    stack(16, pill('Yes, for a year  ·  Recommended', true), pill('Yes, for good'), pill('No')),
  );
await draw(
  'agents-ask-on-the-card',
  [
    panel(
      { left: 100, top: 230, width: 480, padding: 28, gap: 18 },
      head('Launch', 'In progress'),
      card('#35', 'New price page', 'Needs you', true),
      card('#39', 'Write the guide', 'PS'),
    ),
    question(690, 165, 730),
  ],
  { cx: 640, cy: 420 },
);
await draw('agents-ask-on-the-card-question', [question(360, 170, 800)]);

await draw(
  'one-agent-per-card',
  [
    panel(
      { left: 105, top: 300, width: 292, padding: 32, gap: 12 },
      label('Agent 1', 32, C.accentText, 600),
      label('Holds #38', 26, C.text2),
      label('until 14:20', 26, C.text3),
    ),
    panel(
      { left: 532, top: 130, width: 480, padding: 28, gap: 18 },
      head('To do', '3'),
      card('#38', 'Fix the invite email', 'Agent 1', true),
      card('#39', 'Write the guide', 'Agent 2', true),
      card('#44', 'Pick a demo date', 'Free'),
    ),
    panel(
      { left: 1135, top: 300, width: 292, padding: 32, gap: 12 },
      label('Agent 2', 32, C.accentText, 600),
      label('Holds #39', 26, C.text2),
      label('until 14:35', 26, C.text3),
    ),
  ],
  { cx: 800, cy: 420 },
);

const allowed = (name, on) =>
  row(18, tick(on), label(name, 27, on ? C.text : C.text3, on ? 600 : 400));
const setup = (left, top, name, note, on) =>
  panel(
    { left, top, width: 368, padding: 36, gap: 22 },
    label(name, 36, C.text, 600),
    label(note, 25, C.text2),
    stack(
      18,
      allowed('Read', true),
      allowed('Create cards', on.includes('create')),
      allowed('Update cards', on.includes('update')),
      allowed('Post comments', on.includes('post')),
    ),
  );
await draw(
  'decide-what-an-agent-may-do',
  [
    panel(
      { left: 850, top: 135, width: 560, padding: 44, gap: 30 },
      label('What may this agent do?', 38, C.text, 600),
      stack(
        22,
        allowed('Read boards and cards', true),
        allowed('Update cards', true),
        allowed('Post comments', true),
        allowed('Invite people', false),
        allowed('Delete lists', false),
      ),
    ),
  ],
  { cx: 430, cy: 420, mark: 300 },
);
await draw('decide-what-an-agent-may-do-setups', [
  setup(80, 170, 'The reader', 'Answers questions', []),
  setup(580, 170, 'The worker', 'Takes cards, reports back', ['update', 'post']),
  setup(1080, 170, 'The planner', 'Turns notes into cards', ['create']),
]);

await draw(
  'orbit-inside-your-ai-app',
  [
    panel(
      { left: 310, top: 85, width: 900, padding: 40, gap: 26 },
      box(
        { justifyContent: 'flex-end' },
        box(
          { padding: '16px 24px', borderRadius: 18, backgroundColor: C.line, fontSize: 27 },
          label('Show me the Launch board.', 27),
        ),
      ),
      label('Here it is:', 27, C.text2),
      box(
        {
          gap: 20,
          padding: 24,
          borderRadius: 18,
          backgroundColor: C.bg,
          border: `2px solid ${C.accentLine}`,
        },
        ...[
          ['To do', card('#44', 'Pick a demo date', 'MK'), card('#45', 'Shorten the intro', 'PN')],
          [
            'In progress',
            card('#38', 'Fix the invite email', 'PN', true),
            card('#39', 'Write the guide', 'PS'),
          ],
        ].map(([name, ...cards]) =>
          box(
            { flexDirection: 'column', gap: 16, flex: 1 },
            label(name, 25, C.text2, 600),
            ...cards,
          ),
        ),
      ),
    ),
  ],
  { cx: 800, cy: 420 },
);

await draw(
  'status-that-clears-itself',
  [
    panel(
      { left: 110, top: 220, width: 516, padding: 42, gap: 28 },
      label('On holiday', 40, C.text, 600),
      stack(
        14,
        row(20, label('Starts', 27, C.text3), label('Monday, 9:00', 27, C.text, 600)),
        row(20, label('Ends', 27, C.text3), label('Friday, 18:00', 27, C.text, 600)),
      ),
      row(18, tick(true), label('Do not disturb', 27, C.text, 600)),
    ),
    panel(
      { left: 890, top: 220, width: 516, padding: 42, gap: 28 },
      label('Work hours', 40, C.text, 600),
      row(20, pill('9:00'), label('to', 27, C.text3), pill('18:00')),
      row(
        10,
        ...['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, i) =>
          box(
            {
              width: 62,
              height: 62,
              borderRadius: 12,
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 25,
              fontWeight: 600,
              color: i < 5 ? C.onAccent : C.text3,
              backgroundColor: i < 5 ? C.accent : C.bg2,
            },
            day,
          ),
        ),
      ),
    ),
  ],
  { cx: 800, cy: 420 },
);
