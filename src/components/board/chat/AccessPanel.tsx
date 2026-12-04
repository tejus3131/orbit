// Extracted from BoardChat (card #137): the blocked-mentions strip —
// people/teams a just-sent message mentioned who can't see this board.
// Render-only: every signal stays with the panel (props in, events
// out). A pure move, no behaviour change.
import { Show } from 'solid-js';

import type { BlockedMention, BlockedTeam } from '../../../lib/access';

export function AccessPanel(props: {
  blocked: BlockedMention[];
  blockedTeams: BlockedTeam[];
  accessNote: string | null;
  setAccessNote: (note: string | null) => void;
  accessBusy: boolean;
  /** May editors grant board access themselves (the board's setting)? */
  accessDelegation: boolean;
  /** Workspace owners/admins can always grant — the panel adapts. */
  isWsAdmin: boolean;
  grantAccess: () => Promise<void>;
  askAdmins: () => Promise<void>;
  setBlocked: (blocked: BlockedMention[]) => void;
  setBlockedTeams: (teams: BlockedTeam[]) => void;
}) {
  return (
    <Show
      when={props.blocked.length > 0 || props.blockedTeams.length > 0 || props.accessNote}
      fallback={<span />}
    >
      <div class="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-800 dark:bg-amber-950/50">
        <Show
          when={props.blocked.length > 0 || props.blockedTeams.length > 0}
          fallback={
            <p class="flex items-start gap-2 text-amber-800 dark:text-amber-200">
              <span class="flex-1">{props.accessNote}</span>
              <button
                type="button"
                class="font-semibold text-amber-500 hover:text-amber-800 dark:hover:text-amber-200"
                onClick={() => props.setAccessNote(null)}
              >
                ×
              </button>
            </p>
          }
        >
          <p class="font-semibold text-amber-900 dark:text-amber-100">
            {[
              ...props.blocked.map((person) => person.name),
              ...props.blockedTeams.map((team) => `@${team.name}`),
            ].join(', ')}{' '}
            can’t see this board — no notification was sent.
          </p>
          <div class="mt-2 flex flex-wrap items-center gap-2">
            <Show
              when={props.accessDelegation || props.isWsAdmin}
              fallback={
                <button
                  type="button"
                  disabled={props.accessBusy}
                  class="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                  onClick={() => void props.askAdmins()}
                >
                  {props.accessBusy ? 'Asking…' : 'Ask admins to grant access'}
                </button>
              }
            >
              <button
                type="button"
                disabled={props.accessBusy}
                class="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                onClick={() => void props.grantAccess()}
              >
                {props.accessBusy ? 'Granting…' : 'Give access & notify'}
              </button>
            </Show>
            <button
              type="button"
              class="rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900"
              onClick={() => {
                props.setBlocked([]);
                props.setBlockedTeams([]);
              }}
            >
              Ignore
            </button>
          </div>
        </Show>
      </div>
    </Show>
  );
}
