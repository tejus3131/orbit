// The parts of your account, on top of each of them: the account has no left
// pane (ADR-0060).
import { For, createEffect } from 'solid-js';

import { ACCOUNT_SECTIONS, accountPath, type AccountSection } from '../../lib/nav/addresses';
import { FOCUS } from '../ui/styles';
import { ACCOUNT_SECTION_LABELS } from './account-sections';

export function AccountNav(props: { current: AccountSection }) {
  let list!: HTMLUListElement;
  // A phone has no room for all of them: the row scrolls to the open one.
  createEffect(
    () => props.current,
    () => {
      list
        .querySelector('[aria-current]')
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    },
  );
  return (
    <nav aria-label="Account" class="mb-orb-5 border-b border-orb-line max-[599px]:-mr-4">
      <ul
        ref={list}
        class="-mb-px flex gap-x-orb-3 overflow-x-auto [scrollbar-width:none] min-[600px]:gap-x-orb-4"
      >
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
