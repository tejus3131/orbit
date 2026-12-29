// Something to copy: a command, a config or an address, with a button.
import { Show, createSignal } from 'solid-js';

import { FOCUS } from '../ui/styles';

export function CodeBlock(props: { code: string; label?: string }) {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    await navigator.clipboard.writeText(props.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div class="prose-code">
      <div>
        <span>
          <Show when={props.label}>{props.label}</Show>
        </span>
        <button type="button" class={FOCUS} onClick={() => void copy()}>
          <span aria-live="polite">{copied() ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre tabindex="0">
        <code>{props.code}</code>
      </pre>
    </div>
  );
}
