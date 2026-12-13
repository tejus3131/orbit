// What is being typed into the title and description, and how it is saved:
// never over a teammate's change without being asked, and not lost when the
// drawer closes under the editor (Back, a swipe, another card) or the tab
// is closed. Unsent text is kept per card, with the text it started from.
import { createEffect, createSignal, onCleanup } from 'solid-js';

import { loadDraft, saveDraft } from '../../../lib/draft-store';
import { connectivity } from '../../../lib/offline-state';
import type { CardView } from '../../../lib/boards';
import { refusedOffline } from '../../OfflineToast';
import type { CardDrawerProps } from './types';

type Patch = Parameters<CardDrawerProps['onUpdate']>[1];
type Edit = { base: string; draft: string };
type Field = 'title' | 'description';

const keyOf = (field: Field, cardId: string) => `edit:${field}:${cardId}`;

function kept(field: Field, cardId: string): Edit | null {
  try {
    return JSON.parse(loadDraft(keyOf(field, cardId))) as Edit;
  } catch {
    return null;
  }
}

/** Keep an edit while it differs from where it started; else forget it. */
function keep(field: Field, cardId: string, edit: Edit | null): void {
  saveDraft(keyOf(field, cardId), edit && edit.draft !== edit.base ? JSON.stringify(edit) : '');
}

/** A title is one line, whatever was pasted. */
const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();

export function createEditDrafts(
  props: CardDrawerProps,
  slice: {
    card: () => CardView | undefined;
    editingBody: () => boolean;
    setEditingBody: (editing: boolean) => void;
    onSaved: () => void;
    onDescription: (description: string) => void;
  },
) {
  // Plain values, not signals: they are read while the drawer is being
  // disposed, when the props may already name another card.
  let shown = { id: props.cardId, op: props.clientOp ?? null, title: '', description: '' };
  createEffect(
    () => {
      const card = slice.card();
      return card
        ? {
            id: card.id,
            op: card.client_op ?? null,
            title: card.title,
            description: card.description ?? '',
          }
        : null;
    },
    (next) => {
      if (next) shown = next;
    },
  );
  let title: Edit | null = null;
  let body: Edit | null = null;
  let gone = false;
  const [titleDraft, setTitleDraft] = createSignal<string | null>(null);
  // Set when a typed title was not sent: the header asks what to do with it.
  const [titleHeld, setTitleHeld] = createSignal(false);
  const [bodyDraft, setDraft] = createSignal('');
  const [conflict, setConflict] = createSignal(false);

  const send = (patch: Patch) => {
    props.onUpdate(shown.id, patch, shown.op);
    if (patch.description !== undefined) slice.onDescription(patch.description);
  };
  /** False when offline refused it. */
  const update = (patch: Patch) => {
    if (gone || refusedOffline()) return false;
    send(patch);
    slice.onSaved();
    return true;
  };
  const clashes = (edit: Edit, live: string) => live !== edit.base && live !== edit.draft;

  const dropTitle = () => {
    title = null;
    keep('title', shown.id, null);
    setTitleDraft(null);
    setTitleHeld(false);
  };
  const typeTitle = (draft: string) => {
    title = { base: title?.base ?? shown.title, draft };
    keep('title', shown.id, title);
    setTitleDraft(draft);
  };
  /** `explicit` is Enter or "Use mine": it may replace a teammate's title. */
  const saveTitle = (explicit = false) => {
    // Offline the field turns read only under the caret: keep what was typed.
    if (gone || !title) return;
    const text = oneLine(title.draft);
    if (!text || text === shown.title) return dropTitle();
    // A rename is replaced only once it has been shown: the second Enter.
    if (clashes(title, shown.title) && !(explicit && titleHeld())) return void setTitleHeld(true);
    if (connectivity() === 'offline' || !update({ title: text })) return void setTitleHeld(true);
    dropTitle();
  };

  const closeBody = () => {
    body = null;
    keep('description', shown.id, null);
    setConflict(false);
    slice.setEditingBody(false);
  };
  const startEditing = () => {
    const now = slice.card()?.description ?? '';
    body = kept('description', shown.id) ?? { base: now, draft: now };
    setDraft(body.draft);
    setConflict(clashes(body, now));
    slice.setEditingBody(true);
  };
  const setBodyDraft = (draft: string) => {
    if (body) {
      body.draft = draft;
      keep('description', shown.id, body);
    }
    setDraft(draft);
  };
  const saveBody = (explicit = false) => {
    if (gone || !body) return;
    if (body.draft === body.base) return closeBody();
    if (clashes(body, shown.description) && !conflict()) {
      // First time, only say so; after that a Save press replaces.
      setConflict(true);
      return;
    }
    if (conflict() && !explicit) return;
    // Offline the editor stays open with what was typed (ADR-0026).
    if (body.draft !== shown.description && !update({ description: body.draft })) return;
    closeBody();
  };

  // Text left unsent last time is on screen again, not waiting behind Edit.
  createEffect(
    () => [!!slice.card(), props.canEdit] as const,
    ([loaded, canEdit]) => {
      if (!loaded) return;
      const heading = kept('title', shown.id);
      if (heading && !title) {
        title = heading;
        setTitleDraft(heading.draft);
        setTitleHeld(true);
      }
      if (canEdit && !body && kept('description', shown.id)) startEditing();
    },
  );

  onCleanup(() => {
    gone = true;
    if (connectivity() === 'offline') return;
    const patch: Patch = {};
    const text = title ? oneLine(title.draft) : '';
    if (title && text && text !== shown.title && !clashes(title, shown.title)) {
      patch.title = text;
      keep('title', shown.id, null);
    }
    if (body && body.draft !== body.base && !conflict() && !clashes(body, shown.description)) {
      patch.description = body.draft;
      keep('description', shown.id, null);
    }
    if (Object.keys(patch).length > 0) send(patch);
  });

  return {
    update,
    titleDraft,
    titleHeld,
    typeTitle,
    saveTitle,
    dropTitle,
    bodyDraft,
    setBodyDraft,
    conflict,
    startEditing,
    saveBody,
    cancelBody: closeBody,
  };
}
