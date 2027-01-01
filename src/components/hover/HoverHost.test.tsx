import { createRouter } from '@solidjs/router';
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { EntityContext, createEntityStore } from '../../lib/entity-store';
import type { MeProfile } from '../../lib/auth';
import type { HoverDetail } from '../../lib/hover-detail';
import HoverHost from './HoverHost';

const answers = vi.hoisted(() => ({
  saved: null as unknown,
  fresh: null as null | Promise<unknown>,
}));
vi.mock('../../lib/hover-detail', async (original) => ({
  ...(await original<object>()),
  createHoverReader: () => () => ({ saved: Promise.resolve(answers.saved), fresh: answers.fresh }),
}));

const Router = createRouter({ routes: [] });

const MIA: HoverDetail = {
  kind: 'person',
  person: { id: 'mia', name: 'Mia', avatarUrl: null },
  personId: 'p-mia',
  workspaceId: 'w1',
  email: 'mia@example.test',
  role: 'admin',
  status: { emoji: '🌴', label: 'Away', clearAt: null, dnd: true },
  teams: [{ id: 't1', name: 'Platform' }],
};

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

function setup(chip: string) {
  const store = createEntityStore();
  const holder = document.createElement('div');
  holder.innerHTML = chip;
  document.body.append(holder);
  const view = render(() => (
    <EntityContext value={store}>
      <Router>
        {() => <HoverHost me={() => ({ id: 'me' }) as MeProfile} workspaceId={() => 'w1'} />}
      </Router>
    </EntityContext>
  ));
  const open = async () => {
    fireEvent.pointerOver(holder.firstElementChild!);
    await vi.advanceTimersByTimeAsync(310);
    flush();
  };
  const done = () => {
    view.unmount();
    holder.remove();
  };
  return { store, open, done };
}

it('says who a person is, with controls of its own', async () => {
  answers.fresh = Promise.resolve(MIA);
  const { open, done } = setup('<span data-user-id="mia">Mia</span>');
  await open();
  const card = document.querySelector('[data-hover-card]')!;
  expect(card.getAttribute('aria-label')).toBe('About Mia');
  for (const text of ['Admin', '🌴 Away', 'Do not disturb', 'mia@example.test', 'Platform'])
    expect(card.textContent).toContain(text);
  expect(screen.getByText('Open profile').getAttribute('href')).toBe('/w/w1/p/p-mia');
  expect(screen.getByText('Copy email').tagName).toBe('BUTTON');
  expect(screen.getByText('Copy link').tagName).toBe('BUTTON');
  expect(screen.getByText('Message').tagName).toBe('BUTTON');
  done();
});

it('offers no message to yourself, or without a workspace in common', async () => {
  for (const detail of [
    { ...MIA, person: { ...MIA.person, id: 'me' } },
    { ...MIA, personId: null, workspaceId: null },
  ]) {
    answers.fresh = Promise.resolve(detail);
    const { open, done } = setup('<span data-user-id="mia">Mia</span>');
    await open();
    expect(screen.getByText('Open profile')).toBeTruthy();
    expect(screen.queryByText('Message')).toBeNull();
    done();
  }
});

it('shows what is known at once, offline what was saved, and hears of a rename', async () => {
  answers.fresh = Promise.reject(new Error('offline'));
  answers.fresh.catch(() => {});
  answers.saved = {
    kind: 'tag',
    id: 't',
    name: 'old',
    workspaceId: 'w1',
    description: 'What it is for',
    open: 1,
    latest: [{ id: 'c', number: 7, title: 'Fix it', boardId: 'b' }],
  };
  const { store, open, done } = setup('<span data-tag-id="t">#old</span>');
  store.writeTags('w1', [{ id: 't', name: 'old' }]);
  flush();
  await open();
  const card = document.querySelector('[data-hover-card]')!;
  for (const text of ['#old', '1 open card', 'What it is for', 'Fix it'])
    expect(card.textContent).toContain(text);
  store.writeTags('w1', [{ id: 't', name: 'new' }]);
  flush();
  expect(card.textContent).toContain('#new');
  done();
  answers.saved = null;
});

it('opens nothing for what the viewer may not see', async () => {
  answers.fresh = Promise.resolve(null);
  const { open, done } = setup('<span data-board-id="b">Secret</span>');
  await open();
  expect(document.querySelector('[data-hover-card]')!.textContent).toBe('');
  done();
});
