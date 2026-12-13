// `/open`: where the installed app and the landing page's button start. It
// goes on to the last page you were on, else Home (ADR-0036), and replaces
// itself, so back never returns here.
import { useNavigate } from '@solidjs/router';
import { createMemo, onSettled } from 'solid-js';

import { SignedInOnly } from '../components/home/SignedInOnly';
import { getMe } from '../lib/auth';
import { openHref } from '../lib/nav/resume';

function Resume() {
  const navigate = useNavigate();
  onSettled(() => {
    void openHref().then((to) => navigate(to, { replace: true }));
  });
  return (
    <main class="p-orb-4">
      <p role="status" class="text-sm text-neutral-500">
        Opening…
      </p>
    </main>
  );
}

export default function Open() {
  const me = createMemo(() => getMe());
  return (
    <SignedInOnly me={me}>
      <Resume />
    </SignedInOnly>
  );
}
