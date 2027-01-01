// The parts of your account, as the tabs of one page; each has its address. A phone
// shows them on two lines, none of them out of sight.
import { For } from 'solid-js';

import { ACCOUNT_SECTIONS, accountPath, type AccountSection } from '../../lib/nav/addresses';
import { FOCUS } from '../ui/styles';
import { ACCOUNT_SECTION_LABELS } from './account-sections';

export function AccountNav(props: { current: AccountSection }) {
  return (
    <nav aria-label="Account" class="border-b border-orb-line">
      <ul class="-mb-px flex flex-wrap gap-x-orb-4">
        <For each={ACCOUNT_SECTIONS}>
          {(section) => (
            <li>
              <a
                href={accountPath(section)}
                aria-current={props.current === section ? 'page' : undefined}
                class={[
                  'inline-flex h-9 items-center border-b-2 text-orb-md font-medium whitespace-nowrap pointer-coarse:min-h-11',
                  props.current === section
                    ? 'border-orb-accent-strong text-orb-text'
                    : 'border-transparent text-orb-text-2 hover:text-orb-text',
                  FOCUS,
                ]}
              >
                {ACCOUNT_SECTION_LABELS[section].label}
              </a>
            </li>
          )}
        </For>
      </ul>
    </nav>
  );
}
