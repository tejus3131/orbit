import type { RouteDefinition } from '@solidjs/router';
import { httpStatus } from '@solidjs/web';
import { Show, createMemo } from 'solid-js';

// The catch-all route. httpStatus() sets the response status during SSR
// (a no-op in the browser); it runs in preload so the status code is set
// before the response head flushes.
import { StatusPage } from '../components/StatusPage';
import { getMe } from '../lib/auth';
import { brand } from '../lib/brand';

export const route = {
  preload: () => httpStatus(404),
} satisfies RouteDefinition;

export default function NotFoundRoute() {
  const me = createMemo(() => getMe());
  // A visitor has no Home: its button would ask them to sign in.
  return (
    <Show
      when={me()}
      fallback={
        <StatusPage
          variant="404"
          primary={{ label: `About ${brand.name}`, href: '/' }}
          secondary={{ label: 'Contact us', href: '/contact' }}
        />
      }
    >
      <StatusPage variant="404" />
    </Show>
  );
}
