// The unsent-draft persistence (#123): a draft survives its surface
// dying under it (an in-frame access revocation unmounts the chat
// panel / card drawer mid-typing) by riding localStorage per device,
// and a sent or cleared draft leaves no residue.
import { beforeEach, describe, expect, it } from 'vitest';

import { loadDraft, saveDraft } from './draft-store';

describe('draft-store (#123)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('round-trips a saved draft and restores it after the surface is gone', () => {
    saveDraft('chat:board-1', 'half-typed message');
    expect(loadDraft('chat:board-1')).toBe('half-typed message');
  });

  it('returns empty for a surface with no saved draft', () => {
    expect(loadDraft('chat:board-1')).toBe('');
  });

  it('a sent (cleared) draft removes the stored text', () => {
    saveDraft('comment:card-1', 'draft');
    saveDraft('comment:card-1', '');
    expect(loadDraft('comment:card-1')).toBe('');
  });

  it('surfaces are keyed independently', () => {
    saveDraft('chat:board-1', 'chat text');
    saveDraft('comment:card-1', 'comment text');
    expect(loadDraft('chat:board-1')).toBe('chat text');
    expect(loadDraft('comment:card-1')).toBe('comment text');
  });
});
