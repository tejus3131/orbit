// Extracted from BoardChat (card #137): the blocked-mentions strip —
// people/teams a just-sent message mentioned who can't see this board.
// Render-only: every signal stays with the panel (props in, events
// out). A pure move, no behaviour change.
import { Show } from 'solid-js';

import { Button, IconButton } from '../../ui/Button';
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
      <div class="mb-2 rounded-orb-md bg-orb-warning-tint p-orb-3 text-orb-sm text-orb-text">
        <Show
          when={props.blocked.length > 0 || props.blockedTeams.length > 0}
          fallback={
            <p class="flex items-start gap-2">
              <span class="flex-1">{props.accessNote}</span>
              <IconButton
                icon="x"
                label="Dismiss"
                size="sm"
                onClick={() => props.setAccessNote(null)}
              />
            </p>
          }
        >
          <p class="font-semibold">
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
                <Button
                  size="sm"
                  disabled={props.accessBusy}
                  onClick={() => void props.askAdmins()}
                >
                  {props.accessBusy ? 'Asking…' : 'Ask admins to grant access'}
                </Button>
              }
            >
              <Button
                size="sm"
                disabled={props.accessBusy}
                onClick={() => void props.grantAccess()}
              >
                {props.accessBusy ? 'Granting…' : 'Give access & notify'}
              </Button>
            </Show>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                props.setBlocked([]);
                props.setBlockedTeams([]);
              }}
            >
              Ignore
            </Button>
          </div>
        </Show>
      </div>
    </Show>
  );
}
