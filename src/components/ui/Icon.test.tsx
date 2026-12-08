import { describe, expect, it } from 'vitest';
import { render, screen } from '@solidjs/testing-library';

import { Icon } from './Icon';

describe('Icon', () => {
  it('is hidden decoration unless it is given a label', () => {
    const { container } = render(() => <Icon name="bell" />);
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('with a label it is an image with that name', () => {
    render(() => <Icon name="bell" size={20} label="Notifications" />);
    const icon = screen.getByRole('img', { name: 'Notifications' });
    expect(icon.getAttribute('width')).toBe('20');
    expect(icon.hasAttribute('aria-hidden')).toBe(false);
  });
});
