// Whether something the person started is still on its way: the top bar's mark
// shows it (ADR-0045). Every server call and page change comes through here, so
// a new feature is covered without doing anything.
import * as serverFunctions from '@solidjs/web/server-functions';
import { createSignal } from 'solid-js';

import { CLOSED_HEADER } from './closed-country';
import { functionName } from './function-name';

/** What the mark in the top bar shows; names of the mark's own states. */
export type Progress = 'loading' | 'success' | 'issue';

/** A quick answer shows nothing. */
export const SHOW_AFTER_MS = 400;
/** A call this soon after a press was asked for; the rest is the app's own. */
export const ASKED_WITHIN_MS = 1_000;
export const DONE_MS = 1_200;
export const FAILED_MS = 2_500;

/** Reading, or noting what was seen: over without a word. */
const QUIET = /^(get|read|fetch|preview|recap|mark|push|touch|statusOf|mcpAuth)/;

export function changesSomething(address: string): boolean {
  return !QUIET.test(functionName(address));
}

/** A change that was refused is no success either. A page that may not be read
 *  says so itself, so for reading only a breakdown counts. */
export function outcomeOf(response: Response, changes: boolean): 'saved' | 'failed' | 'quiet' {
  if (response.status >= 500) return 'failed';
  if (!changes) return 'quiet';
  const refused = response.status >= 400 || response.headers.has(serverFunctions.ERROR_HEADER);
  return refused ? 'failed' : 'saved';
}

export function createActivity() {
  const [mark, setMark] = createSignal<Progress | null>(null, { ownedWrite: true });
  let pressedAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown = false;
  /** The best and the worst that happened since the mark came up. */
  let saved = false;
  let failed = false;
  const open = new Set<symbol>();

  const after = (ms: number, run: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  const hide = () => {
    shown = saved = failed = false;
    setMark(null);
  };

  return {
    mark,
    pressed: () => {
      pressedAt = Date.now();
    },
    /** Something began. The answer ends it: `saved` earns the tick. */
    begin(asked = Date.now() - pressedAt < ASKED_WITHIN_MS, changes = true) {
      const id = Symbol();
      // After a save the page reads again: that must not wipe the tick.
      const answered = shown && open.size === 0;
      if (asked && (changes || !answered)) {
        // The last answer is still on show: a new wait takes its place.
        if (open.size === 0) {
          saved = failed = false;
          after(shown ? 0 : SHOW_AFTER_MS, () => {
            shown = true;
            setMark('loading');
          });
        }
        open.add(id);
      }
      return (outcome: 'saved' | 'failed' | 'quiet') => {
        if (!open.delete(id)) return;
        saved ||= outcome === 'saved';
        failed ||= outcome === 'failed';
        if (open.size > 0) return;
        clearTimeout(timer);
        // A failure is said even when it came quickly.
        if (failed) {
          shown = true;
          setMark('issue');
          after(FAILED_MS, hide);
        } else if (shown && saved) {
          setMark('success');
          after(DONE_MS, hide);
        } else hide();
      };
    },
    stop: () => clearTimeout(timer),
  };
}

export type Activity = ReturnType<typeof createActivity>;

/** Follow every press and server call of this page. Returns the way out. */
export function followActivity(activity: Activity): () => void {
  const press = (event: Event) => {
    // Letters going into a field are not a request; Enter may be.
    const typing =
      event instanceof KeyboardEvent &&
      event.key !== 'Enter' &&
      event.target instanceof HTMLElement &&
      event.target.matches('input, textarea, select, [contenteditable]');
    if (!typing) activity.pressed();
  };
  const kinds = ['pointerup', 'keydown', 'change', 'submit'] as const;
  for (const kind of kinds) document.addEventListener(kind, press, { capture: true });
  // The server's half of the module has no such thing, and no presses either.
  if (import.meta.env.SSR) return () => {};
  serverFunctions.configureServerFunctionsClient({
    fetch: async (address, init) => {
      const changes = changesSomething(String(address));
      const end = activity.begin(undefined, changes);
      try {
        const response = await fetch(address, init);
        end(outcomeOf(response, changes));
        // Opened at home, still open abroad: the server shows what is left there.
        if (response.headers.has(CLOSED_HEADER)) window.location.reload();
        return response;
      } catch (cause) {
        // Leaving the page, or a newer question, ends a call on purpose.
        end(init?.signal?.aborted ? 'quiet' : 'failed');
        throw cause;
      }
    },
  });
  return () => {
    for (const kind of kinds) document.removeEventListener(kind, press, { capture: true });
    serverFunctions.configureServerFunctionsClient({ fetch: null });
    activity.stop();
  };
}
