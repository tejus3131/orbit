// Notes are folded away until someone opens them, and a save never silently
// replaces what an agent wrote in the meantime.
import { fireEvent, render, waitFor } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { beforeEach, expect, it, vi } from 'vitest';

import { AgentNotes } from './AgentNotes';
import { OrbitError } from '../../lib/errors/catalogue';

const loadNotes = vi.hoisted(() => vi.fn());
const saveNotes = vi.hoisted(() => vi.fn());
vi.mock('../../lib/board-outbox/direct-sends', () => ({ loadNotes, saveNotes }));

const subject = { card_id: 'c1' };
beforeEach(() => {
  loadNotes.mockReset().mockResolvedValue({ text: 'worktree: a', version: 3 });
  saveNotes.mockReset().mockResolvedValue(4);
});

it('reads nothing until opened', async () => {
  const view = render(() => <AgentNotes subject={subject} canEdit />);
  expect(loadNotes).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button', { name: 'Agent notes' }));
  await waitFor(() => view.getByText('worktree: a'));
  view.unmount();
});

it('saves with the version it read, and keeps the draft when an agent was faster', async () => {
  const view = render(() => <AgentNotes subject={subject} canEdit />);
  fireEvent.click(view.getByRole('button', { name: 'Agent notes' }));
  await waitFor(() => view.getByText('worktree: a'));
  fireEvent.click(view.getByRole('button', { name: 'Edit' }));
  const field = await waitFor(() => view.getByRole('textbox') as HTMLTextAreaElement);
  fireEvent.input(field, { target: { value: 'mine' } });
  flush();

  saveNotes.mockRejectedValueOnce(new OrbitError('CONFLICT', 'changed'));
  loadNotes.mockResolvedValue({ text: 'theirs', version: 4 });
  fireEvent.click(view.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(view.getByRole('alert').textContent).toContain('changed the notes'));
  expect(saveNotes).toHaveBeenLastCalledWith(subject, 'mine', 3);
  expect((view.getByRole('textbox') as HTMLTextAreaElement).value).toBe('mine');

  fireEvent.click(view.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saveNotes).toHaveBeenLastCalledWith(subject, 'mine', 4));
  await waitFor(() => expect(view.queryByRole('textbox')).toBeNull());
  view.unmount();
});

it('someone who may only look gets no Edit', async () => {
  const view = render(() => <AgentNotes subject={subject} canEdit={false} />);
  fireEvent.click(view.getByRole('button', { name: 'Agent notes' }));
  await waitFor(() => view.getByText('worktree: a'));
  expect(view.queryByRole('button', { name: 'Edit' })).toBeNull();
  view.unmount();
});
