// Creates the boards source on the client and hands it to the frame. Its own
// chunk, so a page that is only passing through does not wait for it.
import { Show, onSettled } from 'solid-js';

import { FailureToasts } from '../board/FailureToasts';
import { createDashboardSync, type DashboardSync } from '../dashboard/dashboard-sync';
import { MembershipWatch } from '../MembershipWatch';

export default function BoardsHost(props: { onReady: (sync: DashboardSync | null) => void }) {
  const sync = createDashboardSync();
  onSettled(() => {
    props.onReady(sync);
    return () => props.onReady(null);
  });
  return (
    <>
      <Show when={sync.watchGate()}>
        <MembershipWatch />
      </Show>
      <FailureToasts
        failures={sync.engine.failed()}
        kept={true}
        onRetry={sync.engine.retry}
        onDismiss={sync.engine.dismiss}
      />
    </>
  );
}
