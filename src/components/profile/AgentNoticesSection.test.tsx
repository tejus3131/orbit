import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library';

import { AgentNoticesSection } from './AgentNoticesSection';

const stubs = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('../../lib/status', () => ({
  getMyStatus: () => stubs.get(),
  setAgentNotices: (on: boolean) => stubs.set(on),
}));

afterEach(cleanup);

describe('AgentNoticesSection', () => {
  it('saves the switch, and puts it back when the save fails', async () => {
    stubs.get.mockResolvedValue({ agentNotices: true });
    stubs.set.mockResolvedValueOnce({ agentNotices: false });
    const screen = render(() => <AgentNoticesSection />);
    const toggle = () => screen.getByRole('switch') as HTMLInputElement;
    await waitFor(() => expect(toggle()).toBeChecked());

    fireEvent.click(toggle());
    await waitFor(() => expect(toggle()).toBeEnabled());
    expect(stubs.set).toHaveBeenCalledWith(false);
    expect(toggle()).not.toBeChecked();

    stubs.set.mockRejectedValueOnce(new Error('no'));
    fireEvent.click(toggle());
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(toggle()).not.toBeChecked();
  });
});
