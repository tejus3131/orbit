import { flush } from 'solid-js';
import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CardView, ListRow } from '../../lib/boards';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import { NewCardDialog } from './NewCardDialog';

const lists = [
  { id: 'l1', name: 'To do' },
  { id: 'l2', name: 'Doing' },
] as ListRow[];
const taken = {
  id: 'c1',
  number: 7,
  title: 'Taken',
  resolved_at: null,
  links: [{ url: 'https://github.com/a/b/pull/1', key: 'github.com/a/b/pull/1' }],
} as unknown as CardView;

function open(over: Partial<Parameters<typeof NewCardDialog>[0]> = {}) {
  const store = createEntityStore();
  const onAdd = vi.fn();
  const onClose = vi.fn();
  const view = render(() => (
    <EntityContext value={store}>
      <NewCardDialog
        board={{ id: 'b1', name: 'Board' }}
        workspaceId=""
        lists={lists}
        cards={[taken]}
        crossCards={[]}
        workspaceBoards={[]}
        workspaceTags={[]}
        members={[]}
        teams={[]}
        canEdit
        onAdd={onAdd}
        onClose={onClose}
        {...over}
      />
    </EntityContext>
  ));
  return { ...view, onAdd, onClose };
}
const type = (label: string, value: string) => {
  fireEvent.input(screen.getByLabelText(label), { target: { value } });
  flush();
};
const submit = () => {
  fireEvent.click(screen.getByText('Add card'));
  flush();
};

describe('NewCardDialog', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(cleanup);

  it('sends everything in one go, with a link still in its field', () => {
    const { onAdd, onClose } = open();
    type('Title', '  Ship it ');
    fireEvent.change(screen.getByLabelText('List'), { target: { value: 'l2' } });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'high' } });
    type('Link address', 'https://example.com/spec');
    submit();
    expect(onAdd).toHaveBeenCalledExactlyOnceWith('l2', 'Ship it', {
      description: '',
      priority: 'high',
      tags: [],
      assignees: [],
      links: ['https://example.com/spec'],
    });
    expect(onClose).toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it('needs a title, and starts on the first list', () => {
    const { onAdd } = open();
    submit();
    expect(onAdd).not.toHaveBeenCalled();
    type('Title', 'Quick');
    fireEvent.keyDown(screen.getByLabelText('Title'), { key: 'Enter' });
    expect(onAdd.mock.calls[0]?.[0]).toBe('l1');
  });

  it('refuses a link another open card has, and says which', () => {
    const { onAdd } = open();
    type('Title', 'Twice');
    type('Link address', 'https://github.com/a/b/pull/1');
    submit();
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('#7');
  });

  it('keeps what was typed when it is closed', () => {
    const first = open();
    type('Title', 'Half done');
    first.unmount();
    open();
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Half done');
  });

  it('forgets a list that is gone', () => {
    sessionStorage.setItem('orb-draft:new-card:b1', JSON.stringify({ title: 'x', listId: 'gone' }));
    const { onAdd } = open();
    submit();
    expect(onAdd.mock.calls[0]?.[0]).toBe('l1');
  });
});
