// The top of an entity page (a person, a team): who or what it is, then what
// you can do to it. Person and team pages share it so they read the same.
import type { JSX } from '@solidjs/web';

export function EntityHeader(props: {
  picture: JSX.Element;
  title: string;
  children?: JSX.Element;
  actions?: JSX.Element;
}) {
  return (
    <header class="mb-orb-5 flex flex-wrap items-start gap-orb-3">
      {props.picture}
      <div class="min-w-0 flex-1 basis-48">
        <h1 class="truncate text-orb-xl font-semibold">{props.title}</h1>
        <div class="flex flex-col items-start gap-orb-1 text-orb-md text-orb-text-2">
          {props.children}
        </div>
      </div>
      <div class="flex gap-orb-2">{props.actions}</div>
    </header>
  );
}
