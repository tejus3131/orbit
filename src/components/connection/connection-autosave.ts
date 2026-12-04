// Extracted from the connection route (card #137): the autosave — no
// save buttons: every change saves itself. Single-flight per field — a
// save in flight never stacks; the latest change wins when it lands.
// The server is authoritative: on failure the inline error offers a
// retry (the local state stays so nothing is silently lost). This hook
// owns the name field and the status/error signals; the selection it
// saves stays with the route (the detail load derives it, the caps
// clamp it). Pure code motion: the timers, the debounces and the
// revalidation keys are exactly what they were when they lived in the
// route.
import { revalidate } from '@solidjs/router';
import { createSignal, onCleanup, type Accessor, type Setter } from 'solid-js';

import {
  normalizeSelection,
  selectionToWorkspaceOps,
  workspaceOpsToSelection,
  type PermissionSelection,
} from '../../lib/mcp-permissions';
import { renameConnection, updateConnectionPermissions } from '../../lib/tokens';

export function createConnectionAutosave(options: {
  tokenId: Accessor<string>;
  /** The shared selection the permissions save sends and reconciles. */
  selection: Accessor<PermissionSelection>;
  setSelection: Setter<PermissionSelection>;
}) {
  const [name, setName] = createSignal('');
  const [status, setStatus] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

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
      await renameConnection(options.tokenId(), name());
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
    const sent = options.selection();
    try {
      const stored = await updateConnectionPermissions(options.tokenId(), sent);
      // The server caps the selection to the user's CURRENT roles. If it
      // stripped anything, say so and reflect what actually landed —
      // never a silent strip the page would quietly undo on the next
      // toggle. Only applied when the user hasn't edited since the save
      // started (their newer edits win; the next save carries them).
      const expected = selectionToWorkspaceOps(normalizeSelection(sent));
      if (JSON.stringify(expected) !== JSON.stringify(stored)) {
        if (options.selection() === sent) options.setSelection(workspaceOpsToSelection(stored));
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
    options.setSelection(next);
    clearTimeout(permsTimer);
    permsTimer = setTimeout(() => void doSavePermissions(), 500);
  };

  const retrySave = () => {
    setError(null);
    if (lastFailed === 'name') void doSaveName();
    else void doSavePermissions();
  };

  return {
    name,
    setName,
    status,
    error,
    /** The revoke op reports into the same inline error surface. */
    setError,
    onNameInput,
    onPermissionsChange,
    retrySave,
  };
}
