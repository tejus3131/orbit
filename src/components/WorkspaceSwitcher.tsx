// The workspace switcher, at the top of the left pane: shows the current
// workspace, goes to the ones you're in and creates new ones.
import { revalidate, useNavigate } from '@solidjs/router';
import { For, Show, createMemo, createSignal, onSettled } from 'solid-js';

import {
  createWorkspace,
  enterWorkspaceOrdered,
  getMyWorkspaces,
  type MyWorkspace,
} from '../lib/workspaces';
import type { MeProfile } from '../lib/auth';
import { errorMessage } from '../lib/error-message';
import { workspacePath } from '../lib/nav/addresses';
import { useOffline } from '../lib/use-offline';
import { OfflineNote } from './OfflineNote';
import { Button } from './ui/Button';
import { Icon } from './ui/Icon';
import { Input } from './ui/Input';
import { FOCUS } from './ui/styles';

const ITEM = `flex min-h-(--orb-control-md) w-full items-center gap-orb-2 rounded-orb-sm px-orb-2 text-left hover:bg-orb-bg-2 disabled:opacity-50 pointer-coarse:min-h-11 ${FOCUS}`;

export function WorkspaceSwitcher(props: { me: () => MeProfile | null }) {
  // #251 — the same gate as the flag sync: an anonymous visitor (no
  // cookie at all, getMe null) never reads the workspaces query, so
  // its refusal never enters a public page's serialized payload
  // (an SSR-time read would error the query and the browser logs the
  // hydrated rejection on every public load). The empty switcher is
  // the honest anonymous face — the [] the read used to answer for
  // the signed-out caller. A client that believes it is signed in
  // (a session that died mid-use) still reads: the query hands back a
  // promise that later rejects — a sync try/catch around the call
  // could never see it — and the rejection surfaces through the
  // async-aware Errored boundary in App, which renders the same
  // quiet empty face while the dashboard's own read carries the user
  // to sign-in.
  const workspaces = createMemo<MyWorkspace[]>(() => {
    if (!props.me()) return [];
    return getMyWorkspaces();
  });
  const [open, setOpen] = createSignal(false);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [creating, setCreating] = createSignal(false);
  const [newName, setNewName] = createSignal('');
  const [createError, setCreateError] = createSignal<string | null>(null);
  let root: HTMLDivElement | undefined;
  // #261 — creating a workspace is a direct server write that can't be
  // queued: offline the entry point says so before the user starts
  // typing, instead of a greyed Create with no reason.
  const offline = useOffline();

  onSettled(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (open() && root && !root.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && open()) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  });

  const current = () => workspaces().find((w) => w.current) ?? workspaces()[0];
  const navigate = useNavigate();

  // The address decides the workspace (ADR-0036): switching is going there,
  // so back returns to the other one. The frame makes it the current one.
  const pick = (id: string) => {
    setOpen(false);
    navigate(workspacePath(id));
  };

  const create = async () => {
    const name = newName().trim();
    if (!name || busy()) return;
    setBusy('create');
    setCreateError(null);
    try {
      const outcome = await enterWorkspaceOrdered(() => createWorkspace(name));
      if (outcome !== 'superseded') {
        revalidate('workspaces');
        revalidate('boards');
        setCreating(false);
        setNewName('');
        setOpen(false);
        navigate(workspacePath(outcome.id));
      }
    } catch (cause) {
      setCreateError(errorMessage(cause, 'Could not create the workspace'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div ref={root} class="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open() ? 'true' : 'false'}
        title="Switch workspace"
        class="flex w-full items-center justify-between gap-orb-2 rounded-orb-sm px-orb-2 min-h-(--orb-control-md) pointer-coarse:min-h-11 text-orb-md font-semibold text-orb-text hover:bg-orb-bg-2 focus-visible:outline-2 focus-visible:outline-orb-accent-strong"
        onClick={() => setOpen(!open())}
      >
        <span class="truncate">
          {current()?.name ?? (workspaces().length > 0 ? 'Workspace' : 'Create workspace')}
        </span>
        <span class="text-orb-text-3">
          <Icon name="caret-down" />
        </span>
      </button>

      <Show when={open()}>
        <div
          role="menu"
          class="absolute left-0 top-full z-50 mt-orb-1 w-60 rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-1 text-orb-md text-orb-text shadow-orb-2"
        >
          <p class="px-orb-2 py-orb-1 text-orb-sm text-orb-text-3">Workspaces</p>
          <For each={workspaces()}>
            {(workspace) => (
              <button
                type="button"
                role="menuitem"
                disabled={busy() !== null}
                class={[ITEM, 'justify-between py-orb-1']}
                onClick={() => pick(workspace.id)}
              >
                <span class="min-w-0">
                  <span class="block truncate">{workspace.name}</span>
                  <span class="block text-orb-sm text-orb-text-2 first-letter:uppercase">
                    {workspace.role}
                    {workspace.current ? ' · current' : ''}
                  </span>
                </span>
                <Show when={workspace.current}>
                  <span class="text-orb-accent-text">
                    <Icon name="check" />
                  </span>
                </Show>
              </button>
            )}
          </For>
          <div class="my-orb-1 h-px bg-orb-line" />
          <Show
            when={!creating()}
            fallback={
              <form
                class="flex flex-col gap-orb-2 p-orb-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  void create();
                }}
              >
                <Input
                  aria-label="Workspace name"
                  placeholder="Workspace name…"
                  value={newName()}
                  onInput={setNewName}
                  autofocus
                />
                <Show when={createError()}>
                  <p role="alert" class="text-orb-sm text-orb-danger">
                    {createError()}
                  </p>
                </Show>
                <div class="flex gap-orb-2">
                  <Button
                    type="submit"
                    busy={busy() === 'create'}
                    disabled={!newName().trim() || busy() !== null || offline()}
                  >
                    {busy() === 'create' ? 'Creating…' : 'Create'}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setCreating(false);
                      setCreateError(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
                <Show when={offline()}>
                  <p>
                    <OfflineNote label="Creating a workspace needs a connection" />
                  </p>
                </Show>
              </form>
            }
          >
            <button
              type="button"
              role="menuitem"
              disabled={offline()}
              class={ITEM}
              onClick={() => setCreating(true)}
            >
              + New workspace
            </button>
            <Show when={offline()}>
              <p class="px-orb-2 pb-orb-1">
                <OfflineNote label="Creating a workspace needs a connection" />
              </p>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}
