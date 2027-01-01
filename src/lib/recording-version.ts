// Which yes still covers what we record (ADR-0064). Apart from consent-rules.ts,
// which every page loads.
import type { Consent } from './consent-rules';

/** The version that last changed what we record after a yes. An older yes does
 *  not cover it: whoever gave one answers again in the popup. */
export const RECORDING_VERSION = '2027-01-02';

/** Said yes to being recorded before what we record changed. */
export function yesIsOutdated(consent: Consent | undefined): boolean {
  return consent?.tracking === true && (consent.terms ?? '') < RECORDING_VERSION;
}
