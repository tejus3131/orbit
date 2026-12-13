// A failed read is not a refusal: the invite page offers Retry for it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library';

import AcceptInvite from './[token]';

const stubs = vi.hoisted(() => ({ preview: vi.fn() }));

vi.mock('@solidjs/router', () => ({ useNavigate: () => vi.fn(), revalidate: vi.fn() }));
vi.mock('@solidjs/meta', () => ({ Title: () => null }));
vi.mock('../../lib/workspaces', () => ({
  acceptInvite: vi.fn(),
  enterWorkspaceOrdered: vi.fn(),
  myProfileForRelay: vi.fn(),
  previewInvite: () => stubs.preview(),
}));

afterEach(cleanup);

describe('the invite page', () => {
  it('retries a failed read and then shows the offer', async () => {
    stubs.preview.mockRejectedValueOnce(new Error('Could not open the invitation'));
    stubs.preview.mockResolvedValue({
      state: 'ok',
      workspace: 'Seed Alpha',
      inviter: 'Olivia',
      role: 'member',
      email: 'otto@example.test',
    });
    const props = { params: { token: 't' } } as unknown as Parameters<typeof AcceptInvite>[0];
    const screen = render(() => <AcceptInvite {...props} />);
    const retry = await waitFor(() => screen.getByRole('button', { name: 'Retry' }));
    expect(screen.queryByText(/Ask an admin/)).not.toBeInTheDocument();

    fireEvent.click(retry);
    await waitFor(() => screen.getByRole('button', { name: 'Join workspace' }));
  });
});
