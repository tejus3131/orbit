// The parts both forms of the sign-in page share: the switch between them and
// the Google and GitHub buttons.
import type { JSX } from '@solidjs/web';
import { For, Show } from 'solid-js';

import { brand } from '../../lib/brand';
import { countryName } from '../../lib/closed-country';
import { AUTH, OPEN } from '../../lib/nav/addresses';
import { Button } from '../ui/Button';
import { FOCUS } from '../ui/styles';

const FORMS = [
  { create: false, label: 'Sign in' },
  { create: true, label: 'Create account' },
] as const;

function formHref(create: boolean, next: string): string {
  const query = new URLSearchParams();
  if (create) query.set('form', 'create');
  if (next !== OPEN) query.set('next', next);
  return query.size > 0 ? `${AUTH}?${query}` : AUTH;
}

/** Links, not tabs: each form has an address, so it works without JavaScript and
 *  Back goes to the other one. */
export function AuthTabs(props: { creating: boolean; next: string; onSwitch: () => void }) {
  return (
    <nav
      aria-label="Sign in or create an account"
      class="mt-orb-3 grid grid-cols-2 border-b border-orb-line"
    >
      <For each={FORMS}>
        {(form) => (
          <a
            href={formHref(form.create, props.next)}
            aria-current={form.create === props.creating ? 'page' : undefined}
            onClick={() => props.onSwitch()}
            class={[
              'inline-flex h-(--orb-control-lg) items-center justify-center rounded-t-orb-sm border-b-2 text-orb-md font-medium pointer-coarse:min-h-11',
              form.create === props.creating
                ? 'border-orb-accent-strong text-orb-text'
                : 'border-transparent text-orb-text-2 hover:bg-orb-bg-2',
              FOCUS,
            ]}
          >
            {form.label}
          </a>
        )}
      </For>
    </nav>
  );
}

const PROVIDERS = [
  { id: 'google', label: 'Continue with Google', going: 'Opening Google…' },
  { id: 'github', label: 'Continue with GitHub', going: 'Opening GitHub…' },
] as const;

export type Provider = (typeof PROVIDERS)[number]['id'];

export function ProviderButtons(props: {
  action: JSX.FormHTMLAttributes<HTMLFormElement>['action'];
  creating: boolean;
  next: string;
  disabled: boolean;
  /** The one that was pressed: its page is on the way. */
  going: Provider | null;
  onSubmit: (provider: Provider) => void;
}) {
  return (
    <For each={PROVIDERS}>
      {(provider) => (
        <form
          action={props.action}
          method="post"
          class="flex flex-col"
          onSubmit={() => props.onSubmit(provider.id)}
        >
          <input type="hidden" name="provider" value={provider.id} />
          <input type="hidden" name="form" value={props.creating ? 'create' : 'sign_in'} />
          <Show when={props.next !== OPEN}>
            <input type="hidden" name="next" value={props.next} />
          </Show>
          <Button
            type="submit"
            variant="secondary"
            size="lg"
            busy={props.going === provider.id}
            disabled={props.disabled}
          >
            {props.going === provider.id ? provider.going : provider.label}
          </Button>
        </form>
      )}
    </For>
  );
}

/** Instead of the form for new people, where Orbit is not open. */
export function ClosedNote(props: { country: string | null }) {
  return (
    <p class="mt-orb-4 text-orb-md text-orb-text-2">
      {brand.name} isn’t open in {countryName(props.country) ?? 'your country'} yet, so you can’t
      create an account from there.
    </p>
  );
}

export function OrLine() {
  return (
    <div class="my-orb-3 flex items-center gap-orb-3">
      <span class="h-px flex-1 bg-orb-line" />
      <span class="text-orb-sm text-orb-text-3">or</span>
      <span class="h-px flex-1 bg-orb-line" />
    </div>
  );
}
