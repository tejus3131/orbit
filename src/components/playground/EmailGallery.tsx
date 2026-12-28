// Every email, as a mail app gets it. The frame follows the theme of the
// computer, like a mail app does, and not the switch above.
import { For } from 'solid-js';

import { brand } from '../../lib/brand';
import {
  changeAddressEmail,
  inviteEmail,
  policyEmail,
  releaseEmail,
  renderEmail,
  signInEmail,
  welcomeEmail,
} from '../../lib/emails';
import { Row } from './GalleryParts';

const LINK = `${brand.url}/auth/confirm?code=example`;

const EMAILS = [
  signInEmail(brand, LINK),
  welcomeEmail(brand, LINK),
  changeAddressEmail(brand, LINK),
  inviteEmail(brand, 'Acme', `${brand.url}/invite/example`),
  releaseEmail(brand, '1.0.0', ['Your agents have an inbox of their own', 'Open tabs update']),
  policyEmail(brand, '1 January 2030', ['We record how Orbit is used, and say so']),
].map((email) => renderEmail(email, brand));

export function EmailGallery() {
  return (
    <For each={EMAILS}>
      {(email) => (
        <Row label={email.subject}>
          <iframe
            title={email.subject}
            srcdoc={email.html}
            sandbox=""
            class="h-[36rem] w-full rounded-orb-md border border-orb-line"
          />
          <pre class="w-full overflow-x-auto text-orb-sm text-orb-text-2">{email.text}</pre>
        </Row>
      )}
    </For>
  );
}
