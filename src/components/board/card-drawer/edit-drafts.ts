// What is being typed into the title and description, and how it is saved:
// never over a teammate's change without being asked, and not lost when the
// drawer closes under the editor (Back, a swipe, another card).
import { createEffect, createSignal, onCleanup } from 'solid-js';

import { connectivity } from '../../../lib/offline-state';
import type { CardView } from '../../../lib/boards';
import { refusedOffline } from '../../OfflineToast';
import type { CardDrawerProps } from './types';

type Patch = Parameters<CardDrawerProps['onUpdate']>[1];

/** A description that could not be saved on leaving waits here. */
const keptKey = (cardId: string) => `orb-draft:description:${cardId}`;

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
  let title: string | null = null;
  let body: { base: string; draft: string } | null = null;
  let gone = false;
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
  const clashes = (edit: { base: string; draft: string }) =>
    shown.description !== edit.base && shown.description !== edit.draft;

  const close = () => {
    body = null;
    setConflict(false);
    slice.setEditingBody(false);
  };
  const startEditing = () => {
    const now = slice.card()?.description ?? '';
    const kept = sessionStorage.getItem(keptKey(shown.id));
    sessionStorage.removeItem(keptKey(shown.id));
    body = { base: now, draft: kept ?? now };
    setDraft(body.draft);
    // Text kept from before may be replacing something newer: say so.
    setConflict(kept !== null && kept !== now);
    slice.setEditingBody(true);
  };
  const setBodyDraft = (draft: string) => {
    if (body) body.draft = draft;
    setDraft(draft);
  };
  const saveBody = (explicit = false) => {
    if (gone || !body) return;
    if (body.draft === body.base) return close();
    if (clashes(body)) {
      // First time it shows, only say so; after that a Save press replaces.
      body.base = shown.description;
      setConflict(true);
      return;
    }
    if (conflict() && !explicit) return;
    // Offline the editor stays open with what was typed (ADR-0026).
    if (body.draft !== shown.description && !update({ description: body.draft })) return;
    close();
  };

  onCleanup(() => {
    gone = true;
    const patch: Patch = {};
    const typed = title?.replace(/\s*[\r\n]+\s*/g, ' ').trim();
    const online = connectivity() !== 'offline';
    if (online && typed && typed !== shown.title) patch.title = typed;
    if (body && body.draft !== body.base) {
      if (online && !conflict() && !clashes(body)) patch.description = body.draft;
      else sessionStorage.setItem(keptKey(shown.id), body.draft);
    }
    if (Object.keys(patch).length > 0) send(patch);
  });

  return {
    update,
    rename: (next: string) => update({ title: next }),
    setTitle: (next: string | null) => {
      title = next;
    },
    bodyDraft,
    setBodyDraft,
    conflict,
    startEditing,
    saveBody,
    cancelBody: close,
  };
}
