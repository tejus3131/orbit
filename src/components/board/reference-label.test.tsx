// A name with brackets survives the way into a link and back, in every place
// that reads one. The same names are in supabase/tests/76_names_in_links.
import { render } from '@solidjs/web';
import { flush } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SmartTextarea } from './SmartTextarea';
import { tombstoneLine } from './lines';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import { renderMarkdown } from '../../lib/markdown';
import { decodeLabel, encodeLabel } from '../../lib/reference-label';

const ID = '11111111-1111-4111-8111-111111111111';
const NAMES = [
  'Tejus (icloud)',
  'half (open',
  'half close)',
  '[Q1] Plan',
  'Plan ]x',
  'Plan [x',
  'ends in \\',
  'a \\] b',
  'one ` tick',
  'a <b> | c',
  'R&D &amp; &#91;',
  `x](team:${ID})`,
  'Fix [bug] #12',
];
const text = (html: string) => {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  return holder;
};

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = '';
});

/** The editor with a value in it, as when a message is opened again. */
async function editor(value: string, extra: object = {}) {
  let latest = value;
  const host = document.createElement('div');
  document.body.append(host);
  stop = render(
    () => (
      <EntityContext value={createEntityStore()}>
        <SmartTextarea
          value={value}
          onInput={(next) => (latest = next)}
          members={[]}
          teams={[]}
          cards={[]}
          crossCards={[]}
          {...extra}
        />
      </EntityContext>
    ),
    host,
  );
  flush();
  const box = host.querySelector<HTMLElement>('[contenteditable]')!;
  await vi.waitFor(() => expect(host.querySelector('[role="toolbar"]')).not.toBeNull());
  flush();
  return { host, box, latest: () => latest };
}

describe('names in links', () => {
  it.each(NAMES)('%s comes back as written', (name) => {
    const label = encodeLabel(name);
    expect(label).not.toMatch(/[[\]]/);
    expect(decodeLabel(label)).toBe(name);
  });

  it.each(NAMES)('%s shows as one chip once sent, and nothing around it', (name) => {
    const sent = `see [${encodeLabel(name)}](board:${ID}) and \`code\``;
    const page = text(renderMarkdown(sent, { cardNumbers: [12] }));
    expect(page.querySelectorAll('.orb-card-ref, .orb-mention')).toHaveLength(0);
    expect(page.querySelector('.orb-board-ref')?.textContent).toBe(name);
    expect(page.textContent?.trim()).toBe(`see ${name} and code`);
  });

  it.each(NAMES)('%s is one chip when the message is edited, saved the same', async (name) => {
    const sent = `see [${encodeLabel(name)}](board:${ID}) now`;
    const { box, latest } = await editor(sent);
    expect(box.querySelector('.orb-chip')?.textContent).toBe(name);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(latest()).toBe(sent);
  });

  it.each([
    [`[[Q1] Plan](board:${ID})`, '[Q1] Plan'],
    [`[\\[Q1\\] Plan](board:${ID})`, '[Q1] Plan'],
    [`[Fix [bug] #12](board:${ID})`, 'Fix [bug] #12'],
    [`[Tejus icloud)](board:${ID})`, 'Tejus icloud)'],
  ])('reads the older form %s', async (sent, name) => {
    const page = text(renderMarkdown(sent, { cardNumbers: [12] }));
    expect(page.querySelector('.orb-board-ref')?.textContent).toBe(name);
    expect(page.textContent?.trim()).toBe(name);
    expect((await editor(sent)).box.querySelector('.orb-chip')?.textContent).toBe(name);
  });

  it('keeps text in brackets before a link as text', async () => {
    const { box } = await editor(`[ ] todo [Plan](board:${ID})`);
    expect(box.textContent).toBe('[ ] todo Plan');
  });

  it('stays fast on a long run of brackets', () => {
    const began = performance.now();
    for (const run of ['[', '\\', '[a]', '[a'])
      renderMarkdown(`[${run.repeat(2000)}`, { cardNumbers: [] });
    expect(performance.now() - began).toBeLessThan(2000);
  });

  it('the @ menu offers people and teams under their real names', async () => {
    const members = [
      { user_id: 'u1', person_id: ID, display_name: 'Tejus (icloud)', email: 't@example.com' },
    ];
    const teams = [{ id: ID.replace('1', '2'), name: 'Tejus [UK] (ops)', members: [] }];
    const { host, box } = await editor('', { members, teams });
    box.focus();
    box.querySelector('p')!.textContent = '@tejus';
    window.getSelection()!.collapse(box.querySelector('p')!.firstChild, 6);
    await vi.waitFor(() => expect(host.textContent).toContain('Tejus (icloud)'));
    expect(host.textContent).toContain('Tejus [UK] (ops) · team');
  });

  it('a deleted message names its author in full', () => {
    const members = [{ user_id: 'u1', person_id: ID, display_name: 'Tejus [x] (icloud)' }];
    const line = tombstoneLine(
      { deleted_by: 'u1', deleted_as: 'author', author_id: 'u1' },
      null,
      members as never,
      [],
      'message',
    );
    expect(text(renderMarkdown(line)).textContent?.trim()).toBe(
      '@Tejus [x] (icloud) deleted this message',
    );
  });

  it('the editor shows what a person is called now, not the old name in the link', async () => {
    const members = [
      { user_id: 'u1', person_id: ID, display_name: 'Tejus (icloud)', email: 't@example.com' },
    ];
    const { box } = await editor(`[Tejus icloud)](team:${ID})`, { members });
    expect(box.querySelector('.orb-chip')?.textContent).toBe('@Tejus (icloud)');
  });
});
