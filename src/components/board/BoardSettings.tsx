// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { For, Show, createSignal, onCleanup } from 'solid-js';

import { Avatar } from '../Avatar';
import { type CardView, type ListRow } from '../../lib/boards';

import { type Member, type WorkspaceDetail } from '../../lib/workspaces';
import { setBoardTeamAccess } from '../../lib/teams';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { renderMarkdown } from '../../lib/markdown';
import { Button } from '../ui/Button';
import { AgentNotes } from './AgentNotes';
import { SmartTextarea } from './SmartTextarea';
import { refusedOffline } from '../OfflineToast';
import { OfflineNote } from '../OfflineNote';

const DESCRIPTION_MAX = 4000;

/**
 * Board settings drawer — the board's own management surface:
 *  * name + description (editors)
 *  * per-member access to THIS board (workspace admins): none / view /
 *    write. Grants flip the affected viewer's page instantly (relay) and
 *    are confirmed by the echo — the same pattern as every other op.
 *  * the mention-access (delegation) switch: workspace admins only —
 *    members get a read-only status line (#115).
 *  * delete (board owner or workspace owner/admin).
 * Members with the plain role start at "no access" and are granted per
 * board; owners/admins and the board owner always hold write (their
 * selector renders as a fixed badge, mirroring user_board_access()).
 */
export function BoardSettings(props: {
  boardId: string;
  board: { name: string; description: string };
  canEdit: boolean;
  isWsAdmin: boolean;
  canRetire: boolean;
  /** May editors grant board access themselves (the mention flow)? */
  accessDelegation: boolean;
  onToggleDelegation: (on: boolean) => void;
  detail: WorkspaceDetail;
  meId: string | null;
  deleting: boolean;
  error: string | null;
  /** Surface a failed server write in the drawer's error strip. */
  onError: (message: string) => void;
  /** A team's access changed — mirror on the workspace relay. */
  onTeamAccessChanged: (teamId: string, access: 'edit' | 'view' | null) => void;
  onRename: (name: string) => void;
  onDescribe: (description: string) => void;
  onEffectiveAccess: (member: Member) => 'edit' | 'view' | null;
  onIsGrantable: (member: Member) => boolean;
  onChangeAccess: (userId: string, access: 'edit' | 'view' | null) => void;
  /** Retires the board (#268) — reversible from workspace settings. */
  onRetire: () => void;
  onClose: () => void;
  /** Every card on the board (resolved too) — the retire section's
   *  stakes: everything stays. */
  cardCount: number;
  /** The board's resolved (hidden) cards — the time capsule's view (0059). */
  resolvedCards: CardView[];
  /** List names for the resolved rows (the frozen list each came from). */
  lists: ListRow[];
  /** Bring a resolved card back (the RPC heals position + logs it). */
  onUnresolve: (cardId: string) => void;
}) {
  const [nameDraft, setNameDraft] = createSignal(props.board.name);
  const [descriptionDraft, setDescriptionDraft] = createSignal<string | null>(null);
  const [confirmingRetire, setConfirmingRetire] = createSignal(false);
  /** How many resolved rows show at once — "Show more" grows the slice. */
  const [resolvedShown, setResolvedShown] = createSignal(20);
  // #255 — access, delegation, team access and retire are server ops;
  // offline they disable with the why. Name and description follow
  // `canEdit`, which is false offline (ADR-0026).
  const offline = useOffline();
  // Retiring needs the open cards resolved first (#268); the count comes
  // from the same view the resolved shelf reads.
  const openCards = () => props.cardCount - props.resolvedCards.length;

  // Escape closes (same affordance as the card drawer).
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) props.onClose();
  };
  document.addEventListener('keydown', onKey);
  onCleanup(() => document.removeEventListener('keydown', onKey));

  // The description textarea starts as a mirror of the server value; null
  // means "not editing" (the rendered markdown shows instead).
  const description = () => descriptionDraft() ?? props.board.description;
  const tooLong = () => description().length > DESCRIPTION_MAX;
  const rendered = () => (
    <div
      class="prose-card mt-1 text-sm leading-relaxed"
      // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
      innerHTML={renderMarkdown(props.board.description)}
    />
  );
  const saveDescription = () => {
    if (tooLong()) return;
    // Offline the editor stays open with what was typed (ADR-0026).
    if (refusedOffline()) return;
    if (descriptionDraft() !== null && descriptionDraft() !== props.board.description) {
      props.onDescribe(descriptionDraft()!);
    }
    setDescriptionDraft(null);
  };

  const ACCESS_OPTIONS: { value: 'edit' | 'view' | null; label: string; hint: string }[] = [
    { value: null, label: 'None', hint: 'No access to this board' },
    { value: 'view', label: 'View', hint: 'See the board, no editing' },
    { value: 'edit', label: 'Write', hint: 'Full editing' },
  ];

  const accessOf = (member: Member) => props.onEffectiveAccess(member);

  return (
    <div data-scroll-area="settings" class="min-h-0 flex-1 overflow-y-auto p-5">
      <Show when={props.error} fallback={null}>
        {(error) => (
          <p class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-950 dark:text-red-400">
            {error()}
          </p>
        )}
      </Show>

      {/* ── name + description ───────────────────────────────────────── */}
      <section class="mt-5">
        <h3 class="text-xs font-semibold uppercase tracking-wider text-neutral-400">Details</h3>
        <label class="mt-2 block text-xs text-neutral-400">Name</label>
        <Show
          when={props.canEdit}
          fallback={<p class="mt-1 text-sm font-medium">{props.board.name}</p>}
        >
          <form
            class="mt-1 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const name = nameDraft().trim();
              if (name && name !== props.board.name) props.onRename(name);
            }}
          >
            <input
              class="flex-1"
              value={nameDraft()}
              maxlength="80"
              onInput={(event) => setNameDraft(event.currentTarget.value)}
            />
            <button
              type="submit"
              disabled={nameDraft().trim() === props.board.name}
              class="rounded-md bg-orb-accent px-3 py-1.5 text-xs font-semibold text-orb-on-accent hover:bg-orb-accent-hover disabled:opacity-40"
            >
              Save
            </button>
          </form>
        </Show>

        <label class="mt-3 block text-xs text-neutral-400">Description</label>
        <Show
          when={descriptionDraft() !== null || props.canEdit}
          fallback={
            <Show
              when={props.board.description}
              fallback={<p class="mt-1 text-sm text-orb-text-3">No description</p>}
            >
              {rendered()}
            </Show>
          }
        >
          <Show
            when={descriptionDraft() !== null}
            fallback={
              <>
                <Show when={props.board.description}>{rendered()}</Show>
                <div class="mt-orb-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setDescriptionDraft(props.board.description)}
                  >
                    {props.board.description ? 'Edit description' : 'Add a description'}
                  </Button>
                </div>
              </>
            }
          >
            <form
              class="mt-1 space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                saveDescription();
              }}
            >
              <SmartTextarea
                value={description()}
                onInput={setDescriptionDraft}
                members={[]}
                teams={[]}
                cards={[]}
                crossCards={[]}
                rows={5}
                autofocus
                onSend={saveDescription}
                placeholder="What is this board for? Scope, goals, links…"
              />
              <div class="flex items-center justify-end gap-orb-2">
                <Show when={tooLong()}>
                  <p role="alert" class="flex-1 text-orb-xs text-orb-danger">
                    {`At most ${DESCRIPTION_MAX} characters. This has ${description().length}.`}
                  </p>
                </Show>
                <Button variant="ghost" size="sm" onClick={() => setDescriptionDraft(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={tooLong()}>
                  Save
                </Button>
              </div>
            </form>
          </Show>
        </Show>
      </section>

      <div class="mt-6">
        <AgentNotes subject={{ board_id: props.boardId }} canEdit={props.canEdit} />
      </div>

      {/* ── per-member access to this board ──────────────────────────── */}
      <section class="mt-6">
        <h3 class="text-xs font-semibold uppercase tracking-wider text-neutral-400">
          Access on this board{' '}
          <Show when={props.isWsAdmin}>
            <OfflineNote />
          </Show>
        </h3>
        <Show
          when={props.isWsAdmin}
          fallback={
            <p class="mt-2 text-xs text-neutral-400">
              Only workspace owners and admins can change board access.
            </p>
          }
        >
          <p class="mt-1 text-xs text-neutral-400">
            Members start with no access — grant view or write per board. Changes reach everyone on
            this board instantly.
          </p>
        </Show>
        <ul class="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
          <For each={props.detail.members}>
            {(member) => {
              const current = () => accessOf(member);
              const grantable = () => props.onIsGrantable(member);
              return (
                <li class="flex items-center gap-3 py-2.5">
                  <Avatar
                    src={member.avatar_url}
                    name={member.display_name}
                    email={member.email}
                    size="sm"
                  />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-medium">
                      {member.display_name ?? member.email}
                      <Show when={member.user_id === props.meId}>
                        <span class="ml-1 text-xs font-normal text-neutral-400">(you)</span>
                      </Show>
                    </span>
                    <span class="block truncate text-xs text-neutral-400">
                      {member.role} · workspace member
                    </span>
                  </span>
                  <Show
                    when={grantable() && props.isWsAdmin}
                    fallback={
                      <span
                        title={
                          current() === 'edit'
                            ? 'Always write via their workspace role or board ownership'
                            : 'No access yet'
                        }
                        class={`rounded-full px-2.5 py-1 text-xs font-medium ${
                          current() === 'edit'
                            ? 'bg-orb-sel text-orb-text'
                            : current() === 'view'
                              ? 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
                              : 'bg-neutral-100 text-neutral-400 dark:bg-neutral-800'
                        }`}
                      >
                        {current() === 'edit' ? 'Write' : current() === 'view' ? 'View' : 'None'}
                      </span>
                    }
                  >
                    <div class="flex rounded-lg border border-neutral-200 p-0.5 dark:border-neutral-700">
                      <For each={ACCESS_OPTIONS}>
                        {(option) => (
                          <button
                            type="button"
                            title={option.hint}
                            disabled={offline()}
                            aria-pressed={current() === option.value ? 'true' : 'false'}
                            class={`rounded-md px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed ${
                              current() === option.value
                                ? 'bg-orb-sel text-orb-text'
                                : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                            }`}
                            onClick={() => props.onChangeAccess(member.user_id, option.value)}
                          >
                            {option.label}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </section>

      {/* ── mention access: who may let people in ────────────────────── */}
      <section class="mt-6">
        <h3 class="text-xs font-semibold uppercase tracking-wider text-neutral-400">
          Mention access{' '}
          <Show when={props.isWsAdmin}>
            <OfflineNote />
          </Show>
        </h3>
        {/* The switch is owners/admins only (enforced server-side too).
            Members get one status line and none of the switch's labelling,
            which reads as a statement of fact without the switch (#115). */}
        <Show
          when={props.isWsAdmin}
          fallback={
            <p class="mt-2 rounded-xl border border-neutral-200 p-3 text-xs leading-relaxed text-neutral-400 dark:border-neutral-800">
              Members can grant access:{' '}
              <span class="font-medium text-neutral-600 dark:text-neutral-300">
                {props.accessDelegation ? 'on' : 'off'}
              </span>{' '}
              — set by workspace owners and admins.
            </p>
          }
        >
          <div class="mt-2 flex items-start gap-3 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
            <button
              type="button"
              role="switch"
              aria-checked={props.accessDelegation ? 'true' : 'false'}
              disabled={offline()}
              title="Toggle who may grant access when someone is mentioned without it"
              class={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition disabled:cursor-not-allowed disabled:opacity-50 ${
                props.accessDelegation ? 'bg-orb-accent' : 'bg-neutral-300 dark:bg-neutral-700'
              }`}
              onClick={() => props.onToggleDelegation(!props.accessDelegation)}
            >
              <span
                class={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                  props.accessDelegation ? 'left-[1.375rem]' : 'left-0.5'
                }`}
              />
            </button>
            <div class="min-w-0">
              <p class="text-sm font-medium">Anyone with access can grant board access</p>
              <p class="mt-0.5 text-xs leading-relaxed text-neutral-400">
                When someone is mentioned but can’t see this board:{' '}
                <span class={props.accessDelegation ? 'text-orb-accent-text' : ''}>
                  {props.accessDelegation
                    ? 'the author can let them in directly and notify them.'
                    : 'the author can only ask the workspace owners/admins to grant access.'}
                </span>{' '}
                Owners and admins can always grant, either way.
              </p>
            </div>
          </div>
        </Show>
      </section>

      {/* ── teams: grant the whole team access to this board ──────── */}
      <section class="mt-6">
        <h3 class="text-xs font-semibold uppercase tracking-wider text-neutral-400">Team access</h3>
        <Show
          when={(props.detail.teams.length ?? 0) > 0}
          fallback={
            <p class="mt-2 text-xs text-neutral-400">
              No teams yet — create them from the workspace members page.
            </p>
          }
        >
          <p class="mt-1 text-xs text-neutral-400">
            Granting a team access gives every member that access (individuals can still be tuned
            above).
          </p>
          <ul class="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
            <For each={props.detail.teams}>
              {(team) => {
                const current = () =>
                  (props.detail.teamAccess[props.boardId] ?? []).find(
                    (grant) => grant.teamId === team.id,
                  )?.access ?? null;
                const canManage = () =>
                  props.isWsAdmin ||
                  team.members.some(
                    (member) => member.user_id === props.meId && member.role === 'admin',
                  );
                return (
                  <li class="flex items-center gap-3 py-2.5">
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-medium">
                        @{team.name}
                        <Show when={team.members.some((m) => m.role === 'admin')}>
                          <span class="ml-1 text-orb-xs font-normal text-neutral-400">
                            · {team.members.filter((m) => m.role === 'admin').length} admin
                            {team.members.filter((m) => m.role === 'admin').length === 1 ? '' : 's'}
                          </span>
                        </Show>
                      </span>
                      <span class="block truncate text-xs text-neutral-400">
                        {team.members.length} member{team.members.length === 1 ? '' : 's'}
                      </span>
                    </span>
                    <Show
                      when={canManage()}
                      fallback={
                        <span
                          class={`rounded-full px-2.5 py-1 text-xs font-medium ${
                            current() === 'edit'
                              ? 'bg-orb-sel text-orb-text'
                              : current() === 'view'
                                ? 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
                                : 'bg-neutral-100 text-neutral-400 dark:bg-neutral-800'
                          }`}
                        >
                          {current() === 'edit' ? 'Write' : current() === 'view' ? 'View' : 'None'}
                        </span>
                      }
                    >
                      <div class="flex rounded-lg border border-neutral-200 p-0.5 dark:border-neutral-700">
                        <For each={[null, 'view', 'edit'] as const}>
                          {(option) => (
                            <button
                              type="button"
                              disabled={offline()}
                              aria-pressed={current() === option ? 'true' : 'false'}
                              class={`rounded-md px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed ${
                                current() === option
                                  ? 'bg-orb-sel text-orb-text'
                                  : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                              }`}
                              onClick={() =>
                                void setBoardTeamAccess({
                                  boardId: props.boardId,
                                  teamId: team.id,
                                  access: option,
                                })
                                  .then(() => props.onTeamAccessChanged(team.id, option))
                                  .catch((error: unknown) => {
                                    props.onError(
                                      errorMessage(error, 'Could not change team access'),
                                    );
                                  })
                              }
                            >
                              {option === null ? 'None' : option === 'view' ? 'View' : 'Write'}
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </section>

      {/* ── resolved cards: the time capsule's shelf (0059) ───────────── */}
      <section class="mt-6 border-t border-neutral-200 pt-4 dark:border-neutral-800">
        <h3 class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-neutral-400">
          <span>Resolved cards · {props.resolvedCards.length}</span>
          <a
            href={`/search?board=${props.boardId}&resolved=resolved`}
            class="rounded-md px-1.5 py-0.5 font-medium normal-case tracking-normal text-orb-accent-text hover:bg-orb-bg-2"
            title="Search this board's resolved cards — the search page's resolved view, board pre-filtered"
          >
            Search these
          </a>
        </h3>
        <p class="mt-1 text-xs text-neutral-400">
          Nothing is ever deleted — resolved cards hide from the board and stay fully editable.
          Unresolving returns them to their list.
        </p>
        <Show
          when={props.resolvedCards.length > 0}
          fallback={<p class="mt-2 text-xs text-neutral-400">No resolved cards on this board.</p>}
        >
          <ul class="mt-2 flex flex-col gap-1.5">
            <For each={props.resolvedCards.slice(0, resolvedShown())}>
              {(card) => (
                <li class="flex items-center gap-2 rounded-lg border border-neutral-200 px-3 py-2 text-xs dark:border-neutral-700">
                  <span class="min-w-0 flex-1">
                    <span class="rounded bg-neutral-100 px-1 font-mono text-orb-xs text-neutral-500 dark:bg-neutral-800">
                      #{card.number ?? '–'}
                    </span>{' '}
                    <span class="font-medium">{card.title}</span>
                    <span class="ml-2 text-neutral-400">
                      in {props.lists.find((l) => l.id === card.list_id)?.name ?? 'a deleted list'}
                    </span>
                  </span>
                  <span class="shrink-0 text-neutral-400">
                    {new Date(card.resolved_at!).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </span>
                  <button
                    type="button"
                    class="shrink-0 rounded-md px-2 py-1 font-semibold text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950"
                    onClick={() => props.onUnresolve(card.id)}
                  >
                    Unresolve
                  </button>
                </li>
              )}
            </For>
          </ul>
          <Show when={props.resolvedCards.length > resolvedShown()}>
            <button
              type="button"
              class="mt-2 w-full rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              onClick={() => setResolvedShown(resolvedShown() + 20)}
            >
              Show more ({props.resolvedCards.length - resolvedShown()} left)
            </button>
          </Show>
        </Show>
      </section>

      {/* ── retire (#268) ─────────────────────────────────────────────── */}
      <Show when={props.canRetire}>
        <section class="mt-6 border-t border-neutral-200 pt-4 dark:border-neutral-800">
          <h3 class="text-xs font-semibold uppercase tracking-wider text-neutral-400">
            Retire this board <OfflineNote />
          </h3>
          <p class="mt-1 text-xs text-neutral-400">
            Retiring takes the board off the dashboard, the pickers and search, and makes it
            read-only for everyone — nothing is deleted.{' '}
            <Show when={props.cardCount > 0}>
              Its {props.cardCount} card{props.cardCount === 1 ? '' : 's'}, chat and history stay.
            </Show>{' '}
            Revive it from workspace settings.
          </p>
          <Show
            when={openCards() > 0}
            fallback={
              <Show
                when={confirmingRetire()}
                fallback={
                  <button
                    type="button"
                    disabled={offline()}
                    class="mt-2 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:border-amber-400 hover:text-amber-600 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:border-amber-600 dark:hover:text-amber-400"
                    onClick={() => setConfirmingRetire(true)}
                  >
                    Retire this board…
                  </button>
                }
              >
                <span class="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={props.deleting || offline()}
                    aria-busy={props.deleting ? 'true' : undefined}
                    class="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                    onClick={() => props.onRetire()}
                  >
                    {props.deleting ? 'Retiring…' : 'Retire — nothing is deleted'}
                  </button>
                  <button
                    type="button"
                    class="text-xs font-medium text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300"
                    onClick={() => setConfirmingRetire(false)}
                  >
                    Cancel
                  </button>
                </span>
              </Show>
            }
          >
            <p class="mt-2 text-xs text-amber-600 dark:text-amber-400">
              Resolve the {openCards()} open card{openCards() === 1 ? '' : 's'} first — a board
              retires only when none of its cards is still open.
            </p>
          </Show>
        </section>
      </Show>
    </div>
  );
}
