// Shared links (ADR-0036): `/s/<code>` is an app address squeezed into a short
// string, so a link to a card is about 50 characters instead of 120. No table,
// nothing stored: the code IS the address, and opening it goes through the
// same sign-in and access checks as typing the address.
//
// Format, before base64url: version byte, then the path, a separator, then
// query pairs. A path segment or a value is a word from a fixed list (1 byte),
// a UUID (17 bytes), or a literal (length + UTF-8). Words and keys only ever
// get appended to, so old codes keep working.
//
// A workspace is dropped from `/w/:ws/b|t|p/:id`: the entry address finds it
// again. Only the page and what is open in the panel are shared, never
// `next`, `sent` or `error`, and never scroll or filters' history.
import { isAppPath } from './app-paths';

const VERSION = 1;
const WORDS = [
  'w',
  'b',
  'p',
  't',
  'c',
  'u',
  'home',
  'people',
  'tags',
  'settings',
  'search',
  'notifications',
  'profile',
  'appearance',
  'security',
  'agents',
  'data',
] as const;
const KEYS = [
  'card',
  'chat',
  'settings',
  'on',
  'comment',
  'event',
  'q',
  'board',
  'tag',
  'priority',
  'resolved',
  'tab',
] as const;
/** Never travel in a shared link: they belong to one visit. */
const PRIVATE_KEYS = new Set(['next', 'sent', 'error', 'deletion', 'invited']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_TAG = 0x40;
const LITERAL_TAG = 0x41;
const ONE_TAG = 0x42;
const SEPARATOR = 0x7f;
const KEY_BASE = 0x80;
const MAX_BYTES = 512;
const ENTRY_KINDS = new Set(['b', 'p', 't', 'c']);

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function pushUuid(out: number[], uuid: string): void {
  const hex = uuid.replaceAll('-', '');
  out.push(UUID_TAG);
  for (let i = 0; i < 32; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
}

function pushLiteral(out: number[], text: string): boolean {
  const bytes = encoder.encode(text);
  if (bytes.length > 255) return false;
  out.push(LITERAL_TAG, bytes.length, ...bytes);
  return true;
}

function toBase64Url(bytes: number[]): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(code: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(code)) return null;
  try {
    const binary = atob(code.replaceAll('-', '+').replaceAll('_', '/'));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The code for an app address (path and query), or null when it is not
 *  one that can be shared. */
export function encodeShare(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href, 'https://orbit.internal');
  } catch {
    return null;
  }
  if (url.origin !== 'https://orbit.internal' || !isAppPath(url.pathname)) return null;
  if (url.pathname.startsWith('/s/') || url.pathname === '/open') return null;
  let segments = url.pathname.split('/').filter(Boolean);
  // `/w/<ws>/b/<id>` is shared as `/b/<id>`.
  if (segments[0] === 'w' && segments[2] && ENTRY_KINDS.has(segments[2]) && segments[3]) {
    segments = segments.slice(2);
  }
  const out: number[] = [VERSION];
  for (const segment of segments) {
    const word = WORDS.indexOf(segment as (typeof WORDS)[number]);
    if (word >= 0) out.push(word + 1);
    else if (UUID.test(segment)) pushUuid(out, segment);
    else if (!pushLiteral(out, decodeURIComponent(segment))) return null;
  }
  out.push(SEPARATOR);
  for (const [key, value] of url.searchParams) {
    if (PRIVATE_KEYS.has(key)) continue;
    const known = KEYS.indexOf(key as (typeof KEYS)[number]);
    if (known >= 0) out.push(KEY_BASE + known);
    else if (!pushLiteral(out, key)) return null;
    if (value === '1') out.push(ONE_TAG);
    else if (UUID.test(value)) pushUuid(out, value);
    else if (!pushLiteral(out, value)) return null;
  }
  return out.length <= MAX_BYTES ? toBase64Url(out) : null;
}

/** The app address a code stands for, or null when the code is not one of
 *  ours. The result is always a same-origin app path. */
export function decodeShare(code: string): string | null {
  const bytes = fromBase64Url(code);
  if (!bytes || bytes.length > MAX_BYTES || bytes[0] !== VERSION) return null;
  let at = 1;
  const readUuid = (): string | null => {
    if (at + 16 > bytes.length) return null;
    // Array.from, not Uint8Array#map: that would keep the bytes as numbers.
    const hex = Array.from(bytes.slice(at, at + 16), (b) => b.toString(16).padStart(2, '0')).join(
      '',
    );
    at += 16;
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const readLiteral = (): string | null => {
    const length = bytes[at++];
    if (length === undefined || at + length > bytes.length) return null;
    try {
      const text = decoder.decode(bytes.slice(at, at + length));
      at += length;
      return text;
    } catch {
      return null;
    }
  };
  const segments: string[] = [];
  while (at < bytes.length && bytes[at] !== SEPARATOR) {
    const tag = bytes[at++]!;
    const part =
      tag === UUID_TAG
        ? readUuid()
        : tag === LITERAL_TAG
          ? readLiteral()
          : (WORDS[tag - 1] ?? null);
    if (part === null) return null;
    segments.push(encodeURIComponent(part));
  }
  if (bytes[at++] !== SEPARATOR) return null;
  const params = new URLSearchParams();
  while (at < bytes.length) {
    const tag = bytes[at++]!;
    const key =
      tag === LITERAL_TAG ? readLiteral() : tag >= KEY_BASE ? (KEYS[tag - KEY_BASE] ?? null) : null;
    const kind = bytes[at++];
    const value =
      kind === UUID_TAG
        ? readUuid()
        : kind === LITERAL_TAG
          ? readLiteral()
          : kind === ONE_TAG
            ? '1'
            : null;
    if (key === null || value === null) return null;
    params.append(key, value);
  }
  const path = `/${segments.join('/')}`;
  if (!isAppPath(path) || path.startsWith('/s/') || path === '/open') return null;
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** `/s/<code>` for an app address, or null when it cannot be shared. */
export function sharePath(href: string): string | null {
  const code = encodeShare(href);
  return code ? `/s/${code}` : null;
}
