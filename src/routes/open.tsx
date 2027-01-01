// `/open`: where the installed app and the landing page's button start. It
// always goes on to Home (ADR-0060), and replaces itself, so back never returns
// here.
import { useNavigate } from '@solidjs/router';
import { createMemo, onSettled } from 'solid-js';

import { SignedInOnly } from '../components/home/SignedInOnly';
import { PageLoading } from '../components/ui/Feedback';
import { getMe } from '../lib/auth';
import { HOME } from '../lib/nav/addresses';

function ToHome() {
  const navigate = useNavigate();
  onSettled(() => {
    navigate(HOME, { replace: true });
  });
  return (
    <main>
      <PageLoading label="Opening…" />
    </main>
  );
}

export default function Open() {
  const me = createMemo(() => getMe());
  return (
    <SignedInOnly me={me}>
      <ToHome />
    </SignedInOnly>
  );
}
