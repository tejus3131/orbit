// The queue panel's open state (#258): the connection banner (the
// offline entry) and the panel's own failed/conflict chip (the online
// entry) both open ONE panel, so the flag they share lives here.
// Module state, like the queue itself (lib/offline-queue) — the panel
// is mounted once in App.tsx, and the server never opens it (the
// queue is empty there, so no entry ever renders).
import { createSignal } from 'solid-js';

const [open, setOpen] = createSignal(false);

/** Whether the queue panel is open — the entries and the panel read it. */
export const queuePanelOpen = () => open();

/** Open the queue panel (the banner's and the chip's click). */
export const openQueuePanel = () => setOpen(true);

/** Close it — the × button, Escape, or a queue that emptied. */
export const closeQueuePanel = () => setOpen(false);
