// Orbit's mark, and what it can say (ADR-0045). The two halves are the
// artwork's own outlines and fills (brand/orbit-logo.svg), to the whole unit; the movement is in
// src/styles/orbit-mark.css. Beside words, in a
// button or a line of text, the same shape is drawn by that file alone.
import { For, Show, createUniqueId } from 'solid-js';

export type OrbitMarkState =
  | 'still'
  | 'loading'
  | 'saving'
  | 'success'
  | 'issue'
  | 'offline'
  | 'missing'
  | 'locked'
  | 'waiting';

/** What the badge says, for the states that have one. */
const BADGES: Partial<Record<OrbitMarkState, string>> = {
  success: 'M1220 892L1264 936L1344 852',
  issue: 'M1282 830V906M1282 953V954',
  missing: 'M1242 862C1242 806 1322 806 1322 860C1322 892 1282 888 1282 922M1282 960V961',
  locked: 'M1228 884H1336V950H1228ZM1250 884V858C1250 816 1314 816 1314 858V884',
};

const TOP =
  'M474 781C521 778 573 767 596 755C619 743 627 723 616 704C614 699 609 692 606 687C574 645 566 633 558 612C540 562 544 511 572 456C638 325 798 246 1037 225C1069 222 1077 219 1081 206C1086 188 1067 170 1020 147C924 102 799 96 689 133C532 187 420 311 382 474L379 488L373 492C271 567 226 636 242 691C257 742 327 775 436 781C448 782 460 782 474 781Z';
const BOTTOM =
  'M810 956C835 954 863 950 883 946C900 942 905 941 917 937C987 918 1059 878 1110 832C1178 771 1218 706 1243 615L1248 600L1254 595C1275 579 1317 538 1334 518C1383 459 1389 415 1353 381C1305 335 1183 319 1072 343C1041 349 1035 352 1027 360C1013 374 1015 386 1034 415C1083 485 1081 582 1030 666C1006 707 973 740 927 772C901 790 783 831 713 846C679 853 653 858 628 862C591 868 583 872 577 884C569 902 582 915 622 930C676 951 745 960 810 956Z';
/** The artwork moved so that its empty centre is the middle of the picture. On
 *  the paths, not in the view box: browsers disagree on where a view box that
 *  does not start at 0 has its centre, and the mark would turn around the wrong
 *  point. */
const AT = 'translate(-172 113)';
const TOP_FOLD =
  'M0 955C80 815 160 700 242 612C320 530 410 462 498 411C590 360 690 325 780 280L1536 120V1024H0Z';
const BOTTOM_FOLD =
  'M880 792L912 783C1000 748 1080 710 1140 674C1170 656 1195 639 1215 624C1240 604 1290 578 1345 562H1536V0H880Z';

/** Each side's fill, and the fill of its fold: a line and three colours. */
const FILLS = [
  ['a', 968, 45, 300, 558, '#f8e699', '#f2cc4d', '#e4b112'],
  ['b', 389, 367, 481, 784, '#f9e79b', '#f3d262', '#e4b00f'],
  ['c', 1167, 331, 1186, 771, '#e5b315', '#f3d262', '#f9e89e'],
  ['d', 1249, 509, 716, 1042, '#dfaa07', '#eec02d', '#f8e596'],
] as const;

export function OrbitMark(props: {
  state?: OrbitMarkState;
  size?: number;
  /** Said to screen readers. Leave it out when text beside it says the same. */
  label?: string;
}) {
  const id = createUniqueId();
  const state = () => props.state ?? 'still';
  const url = (name: string) => `url(#${id}${name})`;
  const Halves = () => (
    <>
      <g class="orb-mark-top">
        <path transform={AT} d={TOP} fill={url('a')} />
        <path transform={AT} d={TOP} fill={url('b')} clip-path={url('e')} />
      </g>
      <g class="orb-mark-bottom">
        <path transform={AT} d={BOTTOM} fill={url('d')} />
        <path transform={AT} d={BOTTOM} fill={url('c')} clip-path={url('f')} />
      </g>
    </>
  );
  return (
    <svg
      class="orb-mark"
      data-state={state()}
      data-small={(props.size ?? 72) <= 40 ? '' : undefined}
      viewBox="0 0 1280 1280"
      width={props.size ?? 72}
      height={props.size ?? 72}
      role={props.label ? 'img' : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : 'true'}
    >
      <defs>
        <For each={FILLS}>
          {([name, x1, y1, x2, y2, start, middle, end]) => (
            <linearGradient
              id={id + name}
              gradientUnits="userSpaceOnUse"
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
            >
              <stop offset="0" stop-color={start} />
              <stop offset=".455" stop-color={middle} />
              <stop offset="1" stop-color={end} />
            </linearGradient>
          )}
        </For>
        <clipPath id={`${id}e`}>
          <path d={TOP_FOLD} />
        </clipPath>
        <clipPath id={`${id}f`}>
          <path d={BOTTOM_FOLD} />
        </clipPath>
      </defs>
      <g class="orb-mark-body">
        <Halves />
      </g>
      <Show when={state() === 'saving' || state() === 'success'}>
        <g class="orb-mark-fill">
          <Halves />
        </g>
      </Show>
      <Show when={BADGES[state()]}>
        {(badge) => (
          <g class="orb-mark-badge">
            <circle cx="1110" cy="1005" r="140" />
            <path transform={AT} pathLength="1" d={badge()} />
          </g>
        )}
      </Show>
    </svg>
  );
}
