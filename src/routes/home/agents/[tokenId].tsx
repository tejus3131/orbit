// The MCP connection detail page: rename, change what the connection may
// do (the same org → entity → action picker the consent flow uses), and
// revoke — with a warning that revoking means reconnecting the client.
// A wiring route (card #137): the detail read + live caps and the
// autosave live in hooks under components/connection/, and the header,
// picker, save-status and revoke sections are render-only panels. The
// route keeps the shared permission selection, the revoke op and the
// offline gate.
import { BackLink } from '../../../components/frame/BackLink';
import { Page } from '../../../components/frame/Page';
import { Title } from '@solidjs/meta';
import { revalidate, useNavigate, type RouteProps } from '@solidjs/router';
import { Show, createEffect, createSignal } from 'solid-js';

import { StatusPage } from '../../../components/StatusPage';
import { showOfflineToast } from '../../../components/OfflineToast';
import { createConnectionDetail } from '../../../components/connection/connection-detail';
import { createConnectionAutosave } from '../../../components/connection/connection-autosave';
import { ConnectionHeader } from '../../../components/connection/ConnectionHeader';
import { ConnectionPermissions } from '../../../components/connection/ConnectionPermissions';
import { ConnectionSaveStatus } from '../../../components/connection/ConnectionSaveStatus';
import { ConnectionRevoke } from '../../../components/connection/ConnectionRevoke';
import type { PermissionSelection } from '../../../lib/mcp-permissions';
import { useOffline } from '../../../lib/use-offline';
import { accountPath } from '../../../lib/nav/addresses';
import { namePage } from '../../../lib/nav/page-name';
import { brand } from '../../../lib/brand';
import { revokeApiToken } from '../../../lib/tokens';

export default function ConnectionPage(props: RouteProps<'/home/agents/:tokenId'>) {
  const navigate = useNavigate();
  // #255 — nothing on this page queues offline (rename, permissions and
  // revoke all hit api_tokens directly), so every control reads the
  // combined verdict and says why, disabled. The connection itself
  // keeps rendering.
  const offline = useOffline();
  const tokenId = () => props.params.tokenId;

  // The page's shared editable state: the detail load derives it, the
  // membership caps clamp it, the autosave saves it.
  const [selection, setSelection] = createSignal<PermissionSelection>({
    workspaces: {},
    account: {},
  });

  const save = createConnectionAutosave({ tokenId, selection, setSelection });
  const detail = createConnectionDetail({
    tokenId,
    offline,
    navigate,
    setName: save.setName,
    selection,
    setSelection,
  });

  namePage(tokenId, () => (detail.connection() ? save.name() : null));

  const [busy, setBusy] = createSignal(false);
  const revoke = async () => {
    if (busy()) return;
    setBusy(true);
    save.setError(null);
    try {
      await revokeApiToken(tokenId());
      // The row is gone server-side; every cached view of it must go
      // before the navigation reads them: the profile list (`my-tokens`)
      // and this page's own detail entry (`connection`) both miss on
      // their next read. Without this the revoked connection sat on
      // /profile until a full reload (#228), and the browser's back
      // button resurrected a ghost detail page.
      revalidate('my-tokens');
      revalidate('connection');
      navigate('/home/agents');
    } catch (err) {
      save.setError(err instanceof Error ? err.message : 'Something went wrong');
      setBusy(false);
    }
  };

  // #261 — offline, a connection the device has never seen cannot
  // render (nothing of it was saved): the gate says so on arrival — the
  // calm page plus the toast — instead of a blank page behind a
  // swallowed fetch. A SAVED connection keeps rendering above. The
  // moment the connection returns, the load above re-runs and the
  // page fills in on its own.
  const blocked = () => offline() && detail.connection() === null;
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
          secondary={{ label: 'Back to your agents', href: '/home/agents' }}
        />
      }
    >
      <Page>
        <Title>{`${save.name() || 'Connection'} - ${brand.name}`}</Title>
        <BackLink href={accountPath('agents')} to="your agents" />
        <ConnectionHeader
          name={save.name()}
          connection={detail.connection()}
          offline={offline()}
          onNameInput={save.onNameInput}
        />
        <Show when={detail.connection()}>
          <ConnectionPermissions
            offline={offline()}
            selection={selection()}
            workspaces={detail.workspaces()}
            onChange={save.onPermissionsChange}
          />
          <ConnectionSaveStatus
            status={save.status()}
            error={save.error()}
            onRetry={save.retrySave}
          />
          <ConnectionRevoke busy={busy()} offline={offline()} onRevoke={() => void revoke()} />
        </Show>
      </Page>
    </Show>
  );
}
