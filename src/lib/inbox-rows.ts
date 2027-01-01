// The newest inbox rows, as the bell last received them: Home's Needs you and
// the left pane's unread counts read the same rows instead of opening a second
// source. Written only in the browser.
import { createSignal } from 'solid-js';

import type { NotificationRow } from './notifications';

const [inboxRows, setInboxRows] = createSignal<NotificationRow[]>([], { ownedWrite: true });
export { inboxRows, setInboxRows };

/** The bell's list is open. */
const [inboxOpen, setInboxOpen] = createSignal(false, { ownedWrite: true });
export { inboxOpen, setInboxOpen };
