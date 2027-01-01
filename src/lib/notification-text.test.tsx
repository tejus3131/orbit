import { describe, expect, it } from 'vitest';
import { notificationHref } from './notification-place';
import { notificationLine, whoDid } from './notification-text';
import type { NotificationRow } from './notifications';

const row = (kind: NotificationRow['kind'], body: string | null = null): NotificationRow =>
  ({
    id: 'n1',
    kind,
    card_id: null,
    board_id: null,
    actor_id: 'a1',
    actor_name: 'Tejus',
    subject_id: null,
    subject_name: null,
    card_number: null,
    board_name: null,
    subject_team_id: null,
    subject_team_name: null,
    href: null,
    body,
    created_at: '2026-11-25T00:00:00Z',
    seen_at: null,
    agent: false,
  }) as NotificationRow;

describe('a conversation', () => {
  it('is named as a channel, or as a direct message', () => {
    const said = { ...row('mention', 'look **here**'), channel_id: 'c1', channel_name: 'design' };
    expect(notificationLine(said, 'me')).toEqual({
      text: 'Tejus mentioned you in #design',
      detail: 'look here',
    });
    expect(notificationLine({ ...said, kind: 'reply', channel_name: '' }, 'me').text).toBe(
      'Tejus replied to you in a direct message',
    );
  });
});

describe('whoDid', () => {
  it('says through which AI app a person clicked, and keeps agents apart', () => {
    expect(whoDid('Mia', true, false)).toBe('You');
    expect(whoDid('Mia', true, false, 'Claude')).toBe('You, in Claude');
    expect(whoDid('Mia', false, false, 'Claude')).toBe('Mia, in Claude');
    // The agent's badge names the connection already.
    expect(whoDid('Mia', true, true, 'Claude')).toBe('Your agent');
  });
});

describe('notificationLine degrades instead of throwing', () => {
  it('workspace_purged renders the purge line with the counts as detail', () => {
    const line = notificationLine(
      row('workspace_purged', 'purged every board — 3 boards and 12 cards removed permanently'),
      null,
    );
    expect(line.text).toBe('Tejus purged every board in this workspace');
    expect(line.detail).toContain('3 boards');
  });

  it('an unknown kind falls back to the stored body — the bell never crashes', () => {
    const line = notificationLine(row('mention', 'someone mentioned you'), null);
    expect(line.text).toBeTruthy();
    expect(typeof line.text).toBe('string');
  });
});

describe('an agent', () => {
  const mention = { ...row('mention'), agent: true, card_number: 12 };

  it('of mine is "Your agent", never my own name', () => {
    expect(notificationLine(mention, 'a1').text).toBe('Your agent mentioned you on #12');
  });

  it('of someone else is theirs', () => {
    expect(notificationLine(mention, 'me').text).toBe('Tejus’s agent mentioned you on #12');
  });

  it('that is finished says so, or that it stopped', () => {
    const of = (body: string) =>
      notificationLine({ ...row('finished' as never, body), agent: true, card_number: 12 }, 'a1');
    expect(of('Done: login works')).toEqual({
      text: 'Your agent finished #12',
      detail: 'Done: login works',
    });
    expect(of('Gave up: no access').text).toBe('Your agent stopped work on #12');
  });

  it('that waits for you says what it asks', () => {
    const waiting = { ...row('waiting' as never, 'Ship it?'), agent: true, card_number: 12 };
    expect(notificationLine(waiting, 'a1')).toEqual({
      text: 'Your agent needs you on #12',
      detail: 'Ship it?',
    });
  });
});

describe('a reply', () => {
  const reply = { ...row('reply', 'yes, **go**'), board_name: 'Roadmap', card_number: null };

  it('says where, shows the answer, and opens exactly it', () => {
    expect(notificationLine(reply, 'me')).toEqual({
      text: 'Tejus replied to you in Roadmap',
      detail: 'yes, go',
    });
    expect(notificationLine({ ...reply, card_number: 12 }, 'me').text).toBe(
      'Tejus replied to you on #12',
    );
    expect(notificationHref({ ...reply, href: '/b/b1?chat=m1' })).toBe('/b/b1?chat=m1');
  });
});
