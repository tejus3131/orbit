// Every email, as a mail app gets it. The frame follows the theme of the
// computer, like a mail app does, and not the switch above.
import { For } from 'solid-js';

import { posts } from '../../lib/blog';
import { brand } from '../../lib/brand';
import {
  changeAddressEmail,
  inviteEmail,
  newsEmail,
  renderEmail,
  signInEmail,
  welcomeEmail,
} from '../../lib/emails';
import { Row } from './GalleryParts';

const LINK = `${brand.url}/auth/confirm?code=example`;

// The real ones, sent or about to be.
const WRITTEN = import.meta.glob<string>('/content/emails/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

const EMAILS = [
  signInEmail(brand, LINK),
  welcomeEmail(brand, LINK),
  changeAddressEmail(brand, LINK),
  inviteEmail(brand, 'Acme', `${brand.url}/invite/example`),
  newsEmail(brand, 'release-1.0.0', '- Your agents have an inbox of their own\n- Open tabs update'),
  ...Object.entries(WRITTEN).map(([path, source]) =>
    newsEmail(brand, path.slice(path.lastIndexOf('/') + 1, -3), source, (slug) =>
      posts.find((post) => post.slug === slug),
    ),
  ),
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
