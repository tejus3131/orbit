// A link naming a tag that is gone says so and can be removed (W3).
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@solidjs/testing-library';

import { FilterChips } from './BoardFilterBar';

describe('FilterChips', () => {
  it('shows an unknown filter with a way to remove it', () => {
    const toggle = vi.fn();
    const state = {
      filters: () => ({ mine: false, people: [], tags: ['gone'], priorities: [] }),
      active: () => true,
      toggle,
    };
    const detail = () => ({ members: [{ person_id: 'p1' }], teams: [], tags: [] });
    const { getByRole } = render(() => (
      <FilterChips state={state as never} detail={detail as never} />
    ));
    fireEvent.click(getByRole('button', { name: 'Remove filter Unknown filter' }));
    expect(toggle).toHaveBeenCalledWith('tags', 'gone');
  });
});
