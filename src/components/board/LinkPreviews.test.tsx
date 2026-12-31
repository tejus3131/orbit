import { cleanup, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, expect, it, vi } from 'vitest';

const linkPreview = vi.hoisted(() => vi.fn());
vi.mock('../../lib/link-preview', () => ({ linkPreview, knownPreview: () => undefined }));

import { LinkPreviews } from './LinkPreviews';

afterEach(cleanup);

it('shows where a link leads, and opens it beside the page', async () => {
  linkPreview.mockResolvedValue({
    url: 'https://a.test/1',
    site: 'A site',
    title: 'A title',
    description: 'A line',
  });
  render(() => <LinkPreviews body="see https://a.test/1" />);
  const link = await screen.findByRole('link', { name: /A title/ });
  expect(link.getAttribute('href')).toBe('https://a.test/1');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.querySelector('img')).toBeNull();
});

it('leaves nothing behind for a page that says nothing', async () => {
  linkPreview.mockResolvedValue(null);
  const { container } = render(() => <LinkPreviews body="see https://a.test/2" />);
  await waitFor(() => expect(container.querySelector('.h-18')).toBeNull());
  expect(screen.queryByRole('link')).toBeNull();
});
