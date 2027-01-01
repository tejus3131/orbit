// What someone types as a link address, made whole, or refused.
const SAFE = /^(https?|mailto|tel):/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const HOST_AND_PORT = /^[\w.-]+:\d+(?:[/?#]|$)/;

export const isSafeAddress = (address: string): boolean => SAFE.test(address);

/** `orbit.dev` becomes `https://orbit.dev`. Null when it is no address, or one
 *  that runs code (`javascript:`, `data:`). */
export function wholeAddress(typed: string): string | null {
  // Browsers skip these inside a scheme, so `java\tscript:` would still run.
  // oxlint-disable-next-line no-control-regex
  const address = typed.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!address || /\s/.test(address)) return null;
  if (SAFE.test(address)) return canParse(address) ? address : null;
  if (SCHEME.test(address) && !HOST_AND_PORT.test(address)) return null;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(address)) return `mailto:${address}`;
  if (address.startsWith('/') && !address.startsWith('//')) {
    return `${window.location.origin}${address}`;
  }
  const whole = `https://${address.replace(/^\/\//, '')}`;
  return canParse(whole) ? whole : null;
}

const canParse = (address: string): boolean => {
  try {
    return Boolean(new URL(address));
  } catch {
    return false;
  }
};

/** The one web address a pasted text is, or null. */
export function onlyAddress(text: string): string | null {
  const one = text.trim();
  return /^https?:\/\/\S+$/i.test(one) && canParse(one) ? one : null;
}
