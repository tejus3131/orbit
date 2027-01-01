// TagInput tests — the #136 surface switch: the picker's suggestions
// resolve the workspace's vocabulary from the entity store by id
// (docs/architecture/ui-data.md rule 1), so a tag created or renamed on
// ANY surface re-sorts the menu in one frame — zero refetches, no prop
// change. The workspaceTags prop stays only as the rule-4 fallback.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { TagInput } from './TagInput';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import { findOrCreateTag } from '../../lib/boards';

vi.mock('../../lib/boards', () => ({ findOrCreateTag: vi.fn() }));

const onChange = vi.fn();
/** jsdom has no popover: the browser's own event opens it. */
const openPicker = (container: HTMLElement) => {
  const popup = container.querySelector('[popover]')!;
  fireEvent(popup, Object.assign(new Event('beforetoggle'), { newState: 'open' }));
  flush();
};

const harness = () => {
  const store = createEntityStore();
  const utils = render(() => (
    <EntityContext value={store}>
      <TagInput workspaceId="ws1" canEdit tags={[]} onChange={onChange} />
    </EntityContext>
  ));
  openPicker(utils.container);
  return { store, ...utils };
};

const type = (utils: ReturnType<typeof harness>, text: string) => {
  const input = utils.container.querySelector('input')!;
  input.focus();
  fireEvent.input(input, { target: { value: text } });
  flush();
};

describe('TagInput (#136 surface switch)', () => {
  it('suggests from the store vocabulary; a store rename repaints the menu without any prop change', () => {
    const h = harness();
    h.store.writeTags('ws1', [
      { id: 't1', name: 'design' },
      { id: 't2', name: 'research' },
    ]);
    flush();
    type(h, 'des');
    expect(h.container.textContent).toContain('#design');

    // The canonical test: ONE store write (a rename from another tab's
    // relay) updates the picker in the same frame — no refetch, no prop.
    h.store.writeTags('ws1', [{ id: 't1', name: 'design-system' }]);
    flush();
    expect(h.container.textContent).toContain('#design-system');
    // The old name is gone (the suggestion list re-derived from the store
    // row — no second copy anywhere).
    expect(
      [...h.container.querySelectorAll('[role=option]')].map((b) => b.textContent),
    ).not.toContain('#design');
    h.unmount();
  });

  it('an existing name is answered from the store — no create RPC', async () => {
    const h = harness();
    h.store.writeTags('ws1', [{ id: 't1', name: 'design' }]);
    flush();
    type(h, 'design');
    const input = h.container.querySelector('input')!;
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(findOrCreateTag).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith([{ id: 't1', name: 'design' }]);
    h.unmount();
  });

  it('a NEW name still goes to the server (the create is a write, not a read)', async () => {
    vi.mocked(findOrCreateTag).mockResolvedValue({ id: 't9', name: 'fresh', description: '' });
    const h = harness();
    type(h, 'fresh');
    expect(h.getByRole('option', { name: 'Create #fresh', hidden: true })).toBeInTheDocument();
    fireEvent.keyDown(h.container.querySelector('input')!, { key: 'Enter' });
    await vi.waitFor(() => {
      expect(findOrCreateTag).toHaveBeenCalledWith('ws1', 'fresh', '');
      expect(onChange).toHaveBeenLastCalledWith([{ id: 't9', name: 'fresh' }]);
    });
    h.unmount();
  });
});
