// Addresses as telemetry may carry them. A search holds what someone typed,
// and an invite or sign-in link holds a secret, so both are cut before an
// event leaves the browser. Page ids stay: they say where, not what.

const SECRET_PATHS = /^(\/(?:invite|join)\/)[^/?#]+/;

/** The parts of a query that say where a visit came from. */
const KEPT = /^utm_(?:source|medium|campaign|term|content)$/;

function cleanPath(path: string): string {
  return path.replace(SECRET_PATHS, '$1…');
}

export function cleanUrl(value: string): string {
  const [, origin = '', rest = ''] = /^(https?:\/\/[^/?#]*)?(.*)$/s.exec(value) ?? [];
  const beforeHash = rest.split('#', 1)[0]!;
  const cut = beforeHash.indexOf('?');
  const path = cleanPath(cut < 0 ? beforeHash : beforeHash.slice(0, cut));
  const kept =
    cut < 0
      ? []
      : [...new URLSearchParams(beforeHash.slice(cut + 1))].filter(([name]) => KEPT.test(name));
  return origin + path + (kept.length > 0 ? `?${new URLSearchParams(kept)}` : '');
}

const isAddress = (value: string): boolean => /^(?:https?:\/\/|\/)/.test(value);

/** Every address inside an event's properties, however deep, and in the keys
 *  too: heatmaps are keyed by page. */
export function cleanAddresses<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return (isAddress(value) ? cleanUrl(value) : value) as T;
  if (value === null || typeof value !== 'object' || depth > 6) return value;
  if (Array.isArray(value)) return value.map((item) => cleanAddresses(item, depth + 1)) as T;
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      isAddress(key) ? cleanUrl(key) : key,
      cleanAddresses(item, depth + 1),
    ]),
  ) as T;
}
