// The one question before something is taken away, ended or revoked (ADR-0047).
// Whoever wants to do that asks here; the app draws one dialog for all of them.
import { createSignal } from 'solid-js';

export type Question = {
  /** Names the thing: "Delete “Doing”?" */
  title: string;
  /** What happens to whom. */
  body: string;
  /** What stays, or how to get it back. */
  note?: string;
  /** What goes with it, one per line. */
  items?: string[];
  /** The verb on the button: "Delete list". */
  action: string;
  /** The way back, where "Cancel" could be read as the action. */
  keep?: string;
  /** Has to be typed first: only for what nobody can bring back. */
  typed?: string;
  /** Also works without a connection. */
  offline?: boolean;
  /** Does it. The dialog waits for a promise, and says why it was refused. */
  run: () => unknown;
};

const [question, setQuestion] = createSignal<Question | null>(null, { ownedWrite: true });
export { question };

export const askFirst = (next: Question) => setQuestion(() => next);
export const closeQuestion = () => setQuestion(null);
