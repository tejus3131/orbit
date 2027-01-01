// `/home/:section`: your account, one section per address (journeys: You).
// A wiring route (card #137): the signed-in gate lives here; the sections are
// panels in components/profile/, each owning its signals and ops. #255 —
// every account-level control is a direct server op: offline they disable
// with the why beside them; the page itself keeps rendering.
import { Title } from '@solidjs/meta';
import { useLocation } from '@solidjs/router';
import { httpStatus } from '@solidjs/web';
import type { RouteDefinition, RouteProps } from '@solidjs/router';
import { Match, Show, Switch, createMemo } from 'solid-js';

import { getMe } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { ACCOUNT_SECTION_LABELS } from '../../components/frame/account-sections';
import { ACCOUNT_SECTIONS, HOME, type AccountSection } from '../../lib/nav/addresses';
import { AccountNav } from '../../components/frame/AccountNav';
import { Page } from '../../components/frame/Page';
import { CursorSwitch } from '../../components/frame/CursorSwitch';
import { SingleKeysSwitch } from '../../components/frame/SingleKeysSwitch';
import { APP_VERSION, COMMIT_SHA } from '../../lib/version';
import { signInHref } from '../../lib/next-path';
import { PasskeyPrompt } from '../../components/PasskeyPrompt';
import { ThemePicker } from '../../components/ThemePicker';
import { StatusPage } from '../../components/StatusPage';
import { PanelBoundary } from '../../components/PanelBoundary';
import { OfflineFallback } from '../../components/OfflineFallback';
import { BackLink } from '../../components/frame/BackLink';
import { Section } from '../../components/profile/Section';
import { PictureNameSection } from '../../components/profile/PictureNameSection';
import { PriorityColorsSection } from '../../components/profile/PriorityColorsSection';
import { McpConnectionsSection } from '../../components/profile/McpConnectionsSection';
import { PasskeySection } from '../../components/profile/PasskeySection';
import { SecuritySection } from '../../components/profile/SecuritySection';
import { AgentNoticesSection } from '../../components/profile/AgentNoticesSection';
import { DeviceNoticesSection } from '../../components/profile/DeviceNoticesSection';
import { NewsEmailsSection } from '../../components/profile/NewsEmailsSection';
import { WorkHoursSection } from '../../components/profile/WorkHoursSection';
import { TrackingSection } from '../../components/profile/TrackingSection';
import { YourDataSection } from '../../components/profile/YourDataSection';
import { DangerZone } from '../../components/profile/DangerZone';

// A signed-out visitor gets the 401 status page (card #119): the SSR
// status is set here in preload (getMe dedupes with the render's read),
// and the sign-in action carries `next` so the ceremony returns here.
export const route = {
  preload: async () => {
    const me = await getMe();
    if (!me) httpStatus(401);
  },
} satisfies RouteDefinition;

export default function AccountPage(props: RouteProps<'/home/:section'>) {
  const me = createMemo(() => getMe());
  const location = useLocation();
  const section = () =>
    ACCOUNT_SECTIONS.find((name) => name === props.params.section) as AccountSection | undefined;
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
        <Show when={section()} fallback={<StatusPage variant="404" />}>
          {(name) => (
            <Page>
              <Title>
                {ACCOUNT_SECTION_LABELS[name()].label} - {brand.name}
              </Title>
              <BackLink href={HOME} to="Home" />
              <h1 class="text-orb-xl font-semibold text-orb-text">Your account</h1>
              <p class="mb-orb-4 truncate text-orb-sm text-orb-text-2">{profile().email}</p>
              <AccountNav current={name()} />
              <h2 class="sr-only">{ACCOUNT_SECTION_LABELS[name()].label}</h2>

              {/* The page's one panel boundary (card #118): a failure in the
                  sections below keeps the header and the sign-out escape. */}
              <PanelBoundary name="profile" route="profile">
                <div>
                  <Switch>
                    <Match when={name() === 'profile'}>
                      <PictureNameSection profile={profile} />
                      <p class="border-t border-orb-line pt-orb-4 text-orb-sm text-orb-text-3">
                        Member since{' '}
                        {new Date(profile().created_at).toLocaleDateString(undefined, {
                          month: 'long',
                          year: 'numeric',
                        })}
                      </p>
                    </Match>
                    <Match when={name() === 'notifications'}>
                      <DeviceNoticesSection />
                      <AgentNoticesSection />
                      <WorkHoursSection />
                      <NewsEmailsSection />
                    </Match>
                    <Match when={name() === 'appearance'}>
                      <Section
                        title="Theme"
                        hint="Defaults to your system, follows you across devices, and switches everywhere instantly."
                      >
                        <ThemePicker theme={() => profile().theme} />
                      </Section>
                      <PriorityColorsSection on={profile().priority_colors} />
                      <Section title="Keyboard and cursor">
                        <div class="flex flex-col items-start gap-orb-1">
                          <SingleKeysSwitch />
                          <CursorSwitch />
                        </div>
                      </Section>
                    </Match>
                    <Match when={name() === 'security'}>
                      <div class="mt-orb-4 empty:hidden">
                        <PasskeyPrompt profile={profile} />
                      </div>
                      <PasskeySection profile={profile} />
                      <SecuritySection />
                    </Match>
                    <Match when={name() === 'agents'}>
                      <McpConnectionsSection />
                    </Match>
                    <Match when={name() === 'data'}>
                      <YourDataSection />
                      <TrackingSection />
                      <DangerZone />
                      <p class="border-t border-orb-line pt-orb-4 text-orb-sm text-orb-text-3">
                        {brand.name} v{APP_VERSION} ({COMMIT_SHA})
                      </p>
                    </Match>
                  </Switch>
                </div>
              </PanelBoundary>
            </Page>
          )}
        </Show>
      )}
    </Show>
  );
}
