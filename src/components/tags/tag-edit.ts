// The tag page's writes: rename and describe in one save, and merge
// (owners/admins). Tags are never deleted — a merge retargets every link.
import { createSignal, type Accessor } from 'solid-js';

import { getTagCardCounts, mergeTags, updateTag } from '../../lib/tags';
import { errorMessage } from '../../lib/error-message';
import { showToast } from '../../lib/toasts';

export function createTagEdit(options: {
  tagId: Accessor<string>;
  /** The workspace engine's refresh — a save re-reads the snapshot. */
  refresh: () => Promise<void>;
  /** The server-confirmed row after a save (#243): the author announces
   *  it on the workspace relay so every open surface's entity store and
   *  detail draft move in the same frame, with zero re-reads. */
  onSaved: (row: { tagId: string; name: string; description: string }) => void;
  /** The tag is gone into another one. */
  onMerged: (targetId: string) => void;
}) {
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  /** Cards that carry this tag, for the merge warning. null until known. */
  const [cards, setCards] = createSignal<number | null>(null);

  const run = async (work: () => Promise<void>): Promise<boolean> => {
    setError(null);
    setBusy(true);
    try {
      await work();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = (patch: { name?: string; description?: string }) =>
    run(async () => {
      const saved = await updateTag(options.tagId(), patch);
      options.onSaved({ tagId: options.tagId(), ...saved });
      await options.refresh();
    });

  const countCards = () => {
    const tagId = options.tagId();
    setCards(null);
    getTagCardCounts([tagId])
      .then((counts) => setCards(counts[tagId] ?? 0))
      .catch(() => {});
  };

  const merge = (targetId: string, targetName: string) =>
    run(async () => {
      const moved = await mergeTags(options.tagId(), targetId);
      showToast({
        message: `Merged into #${targetName}: ${moved.cards} card${moved.cards === 1 ? '' : 's'}, ${moved.mentions} mention${moved.mentions === 1 ? '' : 's'}`,
      });
      options.onMerged(targetId);
    });

  return { error, setError, busy, cards, countCards, save, merge };
}
