// The MCP connection detail page: rename, change what the connection may
// do (the same org → entity → action picker the consent flow uses), and
// revoke — with a warning that revoking means reconnecting the client.
import { Title } from '@solidjs/meta';
import { RouteProps, revalidate, useNavigate } from '@solidjs/router';
import { liveQuery } from '@solidjs/router';
import { Show, createEffect, createSignal, onCleanup, onSettled } from 'solid-js';

import { PermissionPicker } from '../../components/PermissionPicker';
import { StatusPage } from '../../components/StatusPage';
import { showOfflineToast } from '../../components/OfflineToast';
import { listMyWorkspaceChoices } from '../../lib/mcp-auth';
import {
  capFromChoice,
  capSelection,
  normalizeSelection,
  selectionToWorkspaceOps,
  workspaceOpsToSelection,
  type PermissionSelection,
} from '../../lib/mcp-permissions';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../../components/OfflineNote';
import { cancellable, type CancellableStream } from '../../lib/cache';
import { myMembershipWatch } from '../../lib/workspaces';
import { brand } from '../../lib/brand';
import {
  getConnection,
  renameConnection,
  revokeApiToken,
  updateConnectionPermissions,
} from '../../lib/tokens';

/** The connection page's own row shape (the query's own type). */
type Connection = NonNullable<Awaited<ReturnType<typeof getConnection>>>;

export default function ConnectionPage(props: RouteProps<'/connection/:tokenId'>) {
  const navigate = useNavigate();
  const [connection, setConnection] = createSignal<Connection | null>(null);
  const [workspaces, setWorkspaces] = createSignal<
    {
      id: string;
      name: string;
      role: 'member' | 'admin' | 'owner';
      board_creation: string;
      is_team_admin: boolean;
    }[]
  >([]);
  const [selection, setSelection] = createSignal<PermissionSelection>({
    workspaces: {},
    account: {},
  });
  const [name, setName] = createSignal('');
  const [status, setStatus] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [confirmRevoke, setConfirmRevoke] = createSignal(false);
  // #255 — nothing on this page queues offline (rename, permissions and
  // revoke all hit api_tokens directly), so every control reads the
  // combined verdict and says why, disabled. The connection itself
  // keeps rendering.
  const offline = useOffline();

  // #261 — the detail read is offline-wrapped (tokens.ts), so offline
  // the load serves the SAVED copy from the online visit; only a device
  // with nothing saved lands on the gate below. The verdict rides the
  // compute: the load re-runs by itself the moment the connection
  // returns. A failure stays quiet — the gate below owns the
  // nothing-saved story, this retry owns the reconnect.
  createEffect(
    () => [props.params.tokenId, offline()] as const,
    ([tokenId]) => {
      void (async () => {
        try {
          const [detail, choices] = await Promise.all([
            getConnection(tokenId),
            listMyWorkspaceChoices(),
          ]);
          if (!detail) {
            navigate('/profile', { replace: true });
            return;
          }
          setConnection(detail);
          setName(detail.name);
          setWorkspaces(choices);
          // Legacy tokens (pre per-workspace permissions) convert on first
          // save; the picker starts from the flat grant applied everywhere.
          const legacyScope =
            detail.workspace_ops === null
              ? (detail.legacy_workspace_scope ?? choices.map((ws) => ws.id))
              : null;
          setSelection(
            legacyScope
              ? // Legacy token: the flat grant (null = full power) applied to
                // each workspace it was scoped to. First save converts it.
                workspaceOpsToSelection(null, detail.legacy_allowed_ops ?? undefined, legacyScope)
              : workspaceOpsToSelection(detail.workspace_ops),
          );
        } catch {
          // Calm: offline arrivals are gated below; this only hits a
          // mid-load drop, and the reconnect re-run picks it back up.
        }
      })();
    },
  );

  // ── live caps ─────────────────────────────────────────────────────────
  // The picker's offerings depend on org-level facts that can change
  // under the page: my role in a workspace, the board-creation policy, a
  // membership appearing or vanishing. The same membership stream the
  // app-wide watcher feeds on drives this page: on every event the
  // choices re-read and the CURRENT selection is clamped to the new
  // caps, so a demotion takes admin actions out of the picker while the
  // page is open — not on the next reload.
  const wsWatch = liveQuery(myMembershipWatch, 'my-ws');
  // #241 — this page owns its watch subscription: leaving the route
  // cancels it (a raw for-await parks on the quiet channel forever).
  let owned: CancellableStream<'removed' | 'changed'> | null = null;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    owned?.cancel();
  });
  onSettled(() => {
    void (async () => {
      try {
        // The adopt point (#241): the route may leave while the query
        // resolves — nothing will ever pull that iterable; close it.
        const stream = cancellable(await wsWatch());
        if (disposed) {
          stream.cancel();
          return;
        }
        owned = stream;
        for await (const _event of stream) {
          const choices = await listMyWorkspaceChoices();
          setWorkspaces(choices);
          const caps = Object.fromEntries(choices.map((ws) => [ws.id, capFromChoice(ws)]));
          setSelection((current) => capSelection(current, caps));
        }
      } catch {
        // best effort — the next visit re-reads everything
      }
    })();
  });

  // ── autosave ─────────────────────────────────────────────────────────
  // No save buttons: every change saves itself. Single-flight per field —
  // a save in flight never stacks; the latest change wins when it lands.
  // The server is authoritative: on failure the inline error offers a
  // retry (the local state stays so nothing is silently lost).
  let nameTimer: ReturnType<typeof setTimeout> | undefined;
  let permsTimer: ReturnType<typeof setTimeout> | undefined;
  let nameInFlight = false;
  let permsInFlight = false;
  /** Which field the last failure came from — Retry re-saves THAT one. */
  let lastFailed: 'name' | 'perms' | null = null;
  // A debounced save must never fire after the page is gone.
  onCleanup(() => {
    clearTimeout(nameTimer);
    clearTimeout(permsTimer);
  });

  const doSaveName = async () => {
    if (nameInFlight) {
      nameTimer = setTimeout(() => void doSaveName(), 400);
      return;
    }
    nameInFlight = true;
    setError(null);
    setStatus('Saving…');
    try {
      await renameConnection(props.params.tokenId, name());
      // The profile list shows the name and this page's `connection`
      // query caches it — both must miss on their next read, else a
      // revisit inside the cache window serves the old name (#228).
      revalidate('my-tokens');
      revalidate('connection');
      // Success is silence: the save just lands, no "Saved" banner.
      setStatus(null);
      if (lastFailed === 'name') lastFailed = null;
    } catch (err) {
      setStatus(null);
      lastFailed = 'name';
      setError(err instanceof Error ? err.message : 'Could not save the name');
    } finally {
      nameInFlight = false;
    }
  };

  const doSavePermissions = async () => {
    if (permsInFlight) {
      permsTimer = setTimeout(() => void doSavePermissions(), 400);
      return;
    }
    permsInFlight = true;
    setError(null);
    setStatus('Saving…');
    // What was sent — the server's answer is compared against this.
    const sent = selection();
    try {
      const stored = await updateConnectionPermissions(props.params.tokenId, sent);
      // The server caps the selection to the user's CURRENT roles. If it
      // stripped anything, say so and reflect what actually landed —
      // never a silent strip the page would quietly undo on the next
      // toggle. Only applied when the user hasn't edited since the save
      // started (their newer edits win; the next save carries them).
      const expected = selectionToWorkspaceOps(normalizeSelection(sent));
      if (JSON.stringify(expected) !== JSON.stringify(stored)) {
        if (selection() === sent) setSelection(workspaceOpsToSelection(stored));
        setStatus('Saved — some actions were removed to match your current role.');
      } else {
        setStatus(null);
      }
      // The stored grant changed: this page's `connection` query must
      // not resurrect the pre-edit scope on the next visit (#228).
      revalidate('connection');
      if (lastFailed === 'perms') lastFailed = null;
    } catch (err) {
      setStatus(null);
      lastFailed = 'perms';
      setError(err instanceof Error ? err.message : 'Could not save the permissions');
    } finally {
      permsInFlight = false;
    }
  };

  /** Debounced name save (typing settles → save). */
  const onNameInput = (value: string) => {
    setName(value);
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => void doSaveName(), 800);
  };

  /** The picker's changes save themselves (debounced, single-flight). */
  const onPermissionsChange = (next: PermissionSelection) => {
    setSelection(next);
    clearTimeout(permsTimer);
    permsTimer = setTimeout(() => void doSavePermissions(), 500);
  };

  const retrySave = () => {
    setError(null);
    if (lastFailed === 'name') void doSaveName();
    else void doSavePermissions();
  };

  const revoke = async () => {
    if (busy()) return;
    setBusy(true);
    setError(null);
    try {
      await revokeApiToken(props.params.tokenId);
      // The row is gone server-side; every cached view of it must go
      // before the navigation reads them: the profile list (`my-tokens`)
      // and this page's own detail entry (`connection`) both miss on
      // their next read. Without this the revoked connection sat on
      // /profile until a full reload (#228), and the browser's back
      // button resurrected a ghost detail page.
      revalidate('my-tokens');
      revalidate('connection');
      navigate('/profile');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setBusy(false);
    }
  };

  // #261 — offline, a connection the device has never seen cannot
  // render (nothing of it was saved): the gate says so on arrival — the
  // calm page plus the toast — instead of a blank page behind a
  // swallowed fetch. A SAVED connection keeps rendering above. The
  // moment the connection returns, the load above re-runs and the
  // page fills in on its own.
  const blocked = () => offline() && connection() === null;
  createEffect(
    () => blocked(),
    (isBlocked, wasBlocked) => {
      if (isBlocked && !wasBlocked) showOfflineToast("You're offline — can't open this connection");
    },
  );

  return (
    <Show
      when={!blocked()}
      fallback={
        <StatusPage
          variant="offline"
          message="This connection's details aren't saved on this device, so they can't open offline. Your connections are safe — nothing about them changes while you're away."
          secondary={{ label: 'Back to your profile', href: '/profile' }}
        />
      }
    >
      <main class="mx-auto max-w-2xl px-4 py-10">
        <Title>Connection — {brand.name}</Title>
        <p class="text-xs font-semibold uppercase tracking-wider text-indigo-500">MCP connection</p>
        <h1 class="mt-1 text-2xl font-bold tracking-tight">{name() || 'Connection'}</h1>
        <Show when={connection()}>
          <p class="mt-1 text-xs text-neutral-400">
            Created {new Date(connection()!.created_at).toLocaleDateString()} ·{' '}
            <Show when={connection()!.last_used_at} fallback="never used">
              {(lastUsed) => `last used ${new Date(lastUsed()).toLocaleString()}`}
            </Show>
          </p>

          <label class="mt-6 block">
            <span class="mb-1 block text-sm font-medium">Connection name</span>
            <div class="flex items-center gap-2">
              <input
                type="text"
                value={name()}
                maxlength="80"
                disabled={offline()}
                onInput={(event) => onNameInput(event.currentTarget.value)}
                class="w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900"
              />
            </div>
            <OfflineNote />
          </label>

          <div class="mt-6">
            <p class="mb-2 text-sm font-medium">What this connection can do</p>
            <div
              aria-disabled={offline() ? 'true' : undefined}
              class={{ 'pointer-events-none opacity-60': offline() }}
            >
              <PermissionPicker
                selection={selection()}
                workspaces={workspaces()}
                onChange={onPermissionsChange}
              />
            </div>
            <OfflineNote />
          </div>

          <Show when={status()}>
            <p class="mt-3 text-xs text-neutral-400">{status()}</p>
          </Show>
          <Show when={error()}>
            <p
              role="alert"
              class="mt-3 flex items-center justify-between gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
            >
              <span>{error()}</span>
              <button
                type="button"
                onClick={retrySave}
                class="shrink-0 rounded-lg border border-red-300 px-3 py-1 text-xs font-semibold dark:border-red-800"
              >
                Retry
              </button>
            </p>
          </Show>

          <div class="mt-8 border-t border-neutral-200 pt-5 dark:border-neutral-800">
            <p class="mb-2 text-sm font-medium">Revoke connection</p>
            <p class="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Revoking signs the agent out immediately. To keep using it, you'll need to reconnect
              the MCP client through the sign-in flow and grant access again.
            </p>
            <Show
              when={!confirmRevoke()}
              fallback={
                <>
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy() || offline()}
                      onClick={() => void revoke()}
                      class="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
                    >
                      {busy() ? 'Revoking…' : 'Yes, revoke it'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRevoke(false)}
                      class="rounded-xl border border-neutral-300 px-4 py-2 text-sm font-medium dark:border-neutral-700"
                    >
                      Keep it
                    </button>
                  </div>
                  <Show when={offline()}>
                    <p role="status" class="mt-2 text-xs text-amber-600 dark:text-amber-400">
                      You're offline — revoking needs a connection and can't be queued. The agent
                      keeps its access until you revoke it.
                    </p>
                  </Show>
                </>
              }
            >
              <button
                type="button"
                disabled={offline()}
                onClick={() => setConfirmRevoke(true)}
                class="rounded-xl border border-red-300 px-4 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
              >
                Revoke this connection
              </button>
              <OfflineNote />
            </Show>
          </div>
        </Show>
      </main>
    </Show>
  );
}
