// What somebody signed in may be asked: to agree to changed terms, or once more
// whether we may record how they use Orbit. One chunk: most visits never show it.
import { Show } from 'solid-js';

import type { MeProfile, signOut } from '../lib/auth';
import { TermsPopup } from './TermsPopup';
import { TrackingNoticeView } from './TrackingNoticeView';

export default function AccountQuestion(props: {
  terms: boolean;
  me: () => MeProfile | null;
  signOut: typeof signOut;
  onClose: () => void;
}) {
  return (
    <Show when={props.terms} fallback={<TrackingNoticeView onClose={props.onClose} />}>
      <TermsPopup me={props.me} signOut={props.signOut} />
    </Show>
  );
}
