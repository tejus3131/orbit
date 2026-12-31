// Settings whose default is a flag in PostHog, so it can be switched, or tried on
// some people, without a release (docs/guides/add-a-feature-flag.md). A choice
// someone made always wins; these only fill in for people who made none.
//
// Each flag has the variants `control`, `on` and `off`. `control` is the value
// built in here. Off, deleted or not answering, a flag changes nothing.
import type { RawFlagValue } from './flags/evaluate';

export const DEFAULT_FLAGS = {
  agent_notices: { flag: 'default-agent-notices', builtIn: true },
  priority_colors: { flag: 'default-priority-colors', builtIn: false },
} as const;

export type SettingKey = keyof typeof DEFAULT_FLAGS;
export type GivenDefaults = Partial<Record<SettingKey, boolean>>;

/** What to keep for a person. Null: this flag has no value for them, so an
 *  earlier one goes. A flag PostHog did not mention is left out, because an
 *  outage or a used-up quota looks the same as a deleted flag. */
export function defaultsFrom(
  raw: Record<string, RawFlagValue>,
): Partial<Record<SettingKey, boolean | null>> {
  const out: Partial<Record<SettingKey, boolean | null>> = {};
  for (const key of Object.keys(DEFAULT_FLAGS) as SettingKey[]) {
    const { flag, builtIn } = DEFAULT_FLAGS[key];
    const answer = raw[flag];
    if (!answer) continue;
    const { enabled, variant } = answer;
    if (!enabled) out[key] = null;
    else if (variant === 'control') out[key] = builtIn;
    else if (variant === 'on' || variant === 'off') out[key] = variant === 'on';
  }
  return out;
}

/** The name PostHog's experiments know a given default by. */
export function variantOf(key: SettingKey, value: boolean): string {
  if (value === DEFAULT_FLAGS[key].builtIn) return 'control';
  return value ? 'on' : 'off';
}
