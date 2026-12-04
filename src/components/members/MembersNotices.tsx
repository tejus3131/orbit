// Extracted from the members route (card #137): the page-wide feedback
// banners — the error alert and the success notice the panels' callbacks
// set. A panel is its own module so the route stays a wiring file.
import { Show } from 'solid-js';

export function MembersNotices(props: { error: () => string | null; notice: () => string | null }) {
  return (
    <>
      <Show when={props.error()}>
        <p
          role="alert"
          class="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950 dark:text-red-400"
        >
          {props.error()}
        </p>
      </Show>
      <Show when={props.notice()}>
        <p class="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
          {props.notice()}
        </p>
      </Show>
    </>
  );
}
