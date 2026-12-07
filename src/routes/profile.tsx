// The user profile page — a wiring route (card #137): the signed-in
// gate (the 401/offline fallback) and the page frame live here; the
// sections are panels in components/profile/, each owning its signals
// and ops. #255 — every account-level control on this page is a direct
// server op (profile, avatar, passkey, sessions, export, delete):
// offline they disable with the why beside them; the page itself keeps
// rendering.
import { Title } from '@solidjs/meta';
import { useLocation } from '@solidjs/router';
import { httpStatus } from '@solidjs/web';
import type { RouteDefinition } from '@solidjs/router';
import { Show, createMemo } from 'solid-js';

import { getMe } from '../lib/auth';
import { brand } from '../lib/brand';
import { APP_VERSION, COMMIT_SHA } from '../lib/version';
import { parseTheme } from '../lib/theme';
import { signInHref } from '../lib/next-path';
import { MembershipWatch } from '../components/MembershipWatch';
import { PasskeyPrompt } from '../components/PasskeyPrompt';
import { ThemePicker } from '../components/ThemePicker';
import { StatusPage } from '../components/StatusPage';
import { PanelBoundary } from '../components/PanelBoundary';
import { OfflineFallback } from '../components/OfflineFallback';
import { Section } from '../components/profile/Section';
import { PictureNameSection } from '../components/profile/PictureNameSection';
import { McpConnectionsSection } from '../components/profile/McpConnectionsSection';
import { PasskeySection } from '../components/profile/PasskeySection';
import { SecuritySection } from '../components/profile/SecuritySection';
import { WorkHoursSection } from '../components/profile/WorkHoursSection';
import { YourDataSection } from '../components/profile/YourDataSection';
import { DangerZone } from '../components/profile/DangerZone';

// A signed-out visitor gets the 401 status page (card #119): the SSR
// status is set here in preload (getMe dedupes with the render's read),
// and the sign-in action carries `next` so the ceremony returns here.
export const route = {
  preload: async () => {
    const me = await getMe();
    if (!me) httpStatus(401);
  },
} satisfies RouteDefinition;

export default function ProfilePage() {
  const me = createMemo(() => getMe());
  const location = useLocation();
  return (
    <Show
      when={me()}
      fallback={
        // Offline, "no session" may be the network's word, not the
        // server's — the gate shows the offline page instead.
        <OfflineFallback>
          <StatusPage
            variant="401"
            primary={{
              label: 'Sign in',
              href: signInHref(`${location.pathname}${location.search}`),
            }}
          />
        </OfflineFallback>
      }
    >
      {(profile) => (
        <main class="mx-auto max-w-2xl px-4 py-10">
          <MembershipWatch />
          <Title>Profile - {brand.name}</Title>
          <h1 class="text-2xl font-semibold tracking-tight">Your profile</h1>

          {/* The page's one panel boundary (card #118): a failure in the
              sections below keeps the header and the sign-out escape. */}
          <PanelBoundary name="profile" route="profile">
            <div class="mt-6 space-y-5">
              <PasskeyPrompt profile={profile} />

              <PictureNameSection profile={profile} />

              <Section title="Theme">
                <p class="-mt-1 mb-3 text-sm text-neutral-500 dark:text-neutral-400">
                  Defaults to your system, follows you across devices, and switches everywhere
                  instantly.
                </p>
                <ThemePicker theme={() => parseTheme(profile().theme) ?? 'system'} />
              </Section>

              <McpConnectionsSection />

              <PasskeySection profile={profile} />

              <SecuritySection />

              <WorkHoursSection />

              <YourDataSection />

              <Section title="Agents &amp; docs">
                <p class="text-sm text-neutral-500 dark:text-neutral-400">
                  Connect AI agents (Claude, Cursor, your own) to your {brand.name} — they see and
                  manage exactly what your account can, under the same permissions. Create a token
                  above, then follow the guides.
                </p>
                <div class="mt-3 flex flex-wrap gap-2">
                  <a
                    href="/docs/mcp"
                    class="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    MCP connection docs
                  </a>
                </div>
              </Section>

              <p class="text-xs text-neutral-400">
                {brand.name} v{APP_VERSION} ({COMMIT_SHA})
              </p>

              <p class="text-xs text-neutral-400">
                Signed in as {profile().email} · member since{' '}
                {new Date(profile().created_at).toLocaleDateString(undefined, {
                  month: 'long',
                  year: 'numeric',
                })}
              </p>

              <DangerZone />
            </div>
          </PanelBoundary>
        </main>
      )}
    </Show>
  );
}
