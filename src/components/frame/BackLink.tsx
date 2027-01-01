// The way back above the title of a page that is a part of something else.
import { Icon } from '../ui/Icon';

export function BackLink(props: { href: string; to: string }) {
  return (
    <a
      href={props.href}
      class="-ml-1 mb-orb-2 inline-flex min-h-8 items-center gap-orb-1 text-orb-md text-orb-text-2 hover:text-orb-text pointer-coarse:min-h-11"
    >
      <Icon name="caret-left" />
      Back to {props.to}
    </a>
  );
}
