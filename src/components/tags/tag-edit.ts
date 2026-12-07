// Extracted from the tag route (card #137): the tag's editing surface —
// rename (owners/admins) and the description. Tags are never deleted —
// links in messages, comments, and descriptions would dangle; a rename
// keeps every link alive. This hook owns the editing signals; the route
// stays a wiring file (L5 rule 6). Pure code motion: the saves are
// exactly what they were when they lived in the route.
import { createSignal, type Accessor, type Setter } from 'solid-js';

import { updateTag } from '../../lib/tags';
import { errorMessage } from '../../lib/error-message';

export function createTagEdit(options: {
  tagId: Accessor<string>;
  /** The workspace engine's refresh — a save re-reads the snapshot. */
  refresh: () => Promise<void>;
  /** The server-confirmed row after a save (#243): the author announces
   *  it on the workspace relay so every open surface's entity store and
   *  detail draft move in the same frame, with zero re-reads. */
  onSaved?: (row: { tagId: string; name: string; description: string }) => void;
}) {
  const [renaming, setRenaming] = createSignal(false);
  const [renameDraft, setRenameDraft] = createSignal('');
  const [renameError, setRenameError] = createSignal<string | null>(null);
  const rename = async () => {
    if (!renameDraft().trim()) return;
    setRenameError(null);
    try {
      const saved = await updateTag(options.tagId(), { name: renameDraft() });
      setRenaming(false);
      options.onSaved?.({
        tagId: options.tagId(),
        name: saved.name,
        description: saved.description,
      });
      await options.refresh();
    } catch (err) {
      setRenameError(errorMessage(err));
    }
  };
  const [editingDescription, setEditingDescription] = createSignal(false);
  const [descriptionDraft, setDescriptionDraft] = createSignal('');
  const [descriptionError, setDescriptionError] = createSignal<string | null>(null);
  const saveDescription = async () => {
    setEditingDescription(false);
    setDescriptionError(null);
    try {
      const saved = await updateTag(options.tagId(), { description: descriptionDraft() });
      options.onSaved?.({
        tagId: options.tagId(),
        name: saved.name,
        description: saved.description,
      });
      await options.refresh();
    } catch (err) {
      setDescriptionError(errorMessage(err));
    }
  };

  return {
    renaming,
    setRenaming: setRenaming as Setter<boolean>,
    renameDraft,
    setRenameDraft: setRenameDraft as Setter<string>,
    renameError,
    rename,
    editingDescription,
    setEditingDescription: setEditingDescription as Setter<boolean>,
    descriptionDraft,
    setDescriptionDraft: setDescriptionDraft as Setter<string>,
    descriptionError,
    saveDescription,
  };
}
