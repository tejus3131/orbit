// The quiet cross in a chip that can be taken off. Small to look at, a full
// target for a finger.
import { Icon } from './Icon';
import { FOCUS } from './styles';

export function ChipRemove(props: { label: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      class={`relative -mr-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-orb-xs text-orb-text-3 after:absolute after:-inset-1 hover:bg-orb-sel hover:text-orb-text pointer-coarse:after:-inset-3.5 ${FOCUS}`}
      // The chip under it opens something of its own.
      onClick={(event) => {
        event.stopPropagation();
        props.onRemove();
      }}
    >
      <Icon name="x" size={12} />
    </button>
  );
}
