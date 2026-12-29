// Tests for scripts/release.mjs (card #218): the version derivation,
// the changelog draft shape, and the notes extraction deploy-prod rides
// on. The fixtures are real subjects from origin/preview — including
// the trailing squash number GitHub appends — so the draft keeps
// accepting the history it inherits.
import { describe, expect, it } from 'vitest';

import {
  draftEmail,
  draftSection,
  extractNotes,
  nextVersion,
  postFacts,
  postsToAnnounce,
} from './release.mjs';

const COMMITS = [
  // Real subjects (parsed through the commit grammar): feat, fix, perf
  // and the meta types the draft drops.
  { type: 'feat', summary: 'offline UX — banner, watermark, pending badges, install affordance' },
  { type: 'fix', summary: 'sign-in offers passkey and email link to everyone' },
  { type: 'perf', summary: 'cut the board open round trips in half' },
  { type: 'chore', summary: 'bump actions/checkout from 6.1.0 to 7.0.1' },
  { type: 'docs', summary: 'verify ci-cd and observability against the code' },
];

describe('nextVersion', () => {
  it('bumps minor when the range holds a feat', () => {
    expect(nextVersion('0.1.0', ['feat', 'fix', 'chore'])).toBe('0.2.0');
    expect(nextVersion('0.9.3', ['feat'])).toBe('0.10.0');
  });

  it('bumps patch without a feat — fixes and chores alike', () => {
    expect(nextVersion('0.1.0', ['fix', 'fix'])).toBe('0.1.1');
    expect(nextVersion('0.1.0', ['chore', 'docs'])).toBe('0.1.1');
    expect(nextVersion('0.1.0', [])).toBe('0.1.1');
  });
});

describe('draftSection', () => {
  it('groups feat/fix/perf into Keep a Changelog sections and drops meta types', () => {
    const draft = draftSection('0.2.0', '2026-12-12', COMMITS);
    expect(draft).toBe(
      [
        '## [0.2.0] - 2026-12-12',
        '',
        '### Added',
        '- offline UX — banner, watermark, pending badges, install affordance',
        '',
        '### Fixed',
        '- sign-in offers passkey and email link to everyone',
        '',
        '### Changed',
        '- cut the board open round trips in half',
        '',
      ].join('\n'),
    );
  });

  it('keeps order within a group as git log yields it (newest first)', () => {
    const draft = draftSection('0.1.1', '2026-12-12', [
      { type: 'fix', summary: 'second in log order' },
      { type: 'fix', summary: 'first in log order' },
    ]);
    expect(draft).toContain('- second in log order\n- first in log order');
  });

  it('yields the bare heading when nothing in the range is user-facing', () => {
    expect(draftSection('0.1.1', '2026-12-12', [{ type: 'chore', summary: 'tooling' }])).toBe(
      '## [0.1.1] - 2026-12-12\n',
    );
  });
});

describe('extractNotes', () => {
  const CHANGELOG = [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    '## [0.2.0] - 2026-12-12',
    '',
    '### Added',
    '- boards with tags',
    '',
    '## [0.1.0] - 2026-12-05',
    '',
    'First versioned release.',
    '',
    '### Added',
    '- realtime boards',
    '',
  ].join('\n');

  it('returns the version section, stopping at the next heading', () => {
    expect(extractNotes(CHANGELOG, '0.2.0')).toBe('### Added\n- boards with tags');
    expect(extractNotes(CHANGELOG, '0.1.0')).toBe(
      'First versioned release.\n\n### Added\n- realtime boards',
    );
  });

  it('matches the heading by version regardless of the date slot (unreleased sections too)', () => {
    const unreleased = ['## [0.1.0] - Unreleased', '', 'The first versioned release.', ''].join(
      '\n',
    );
    expect(extractNotes(unreleased, '0.1.0')).toBe('The first versioned release.');
  });

  it('returns empty when the version has no section — the caller falls back, never fails', () => {
    expect(extractNotes(CHANGELOG, '9.9.9')).toBe('');
    expect(extractNotes('', '0.1.0')).toBe('');
  });
});

describe('draftEmail', () => {
  it('takes five points, what is new before what is fixed', () => {
    const notes = '### Fixed\n\n- f1\n\n### Added\n\n- a1\n  goes on\n- a2\n- a3\n- a4\n- a5\n- a6';
    expect(draftEmail(notes)).toBe('- a1\n  goes on\n- a2\n- a3\n- a4\n- a5');
    expect(draftEmail('### Fixed\n\n- f1')).toBe('- f1');
  });
});

describe('the blog email', () => {
  it('reads the title and the description of a post', () => {
    expect(
      postFacts('---\ntitle: One: a post\ndescription: Why\ndate: 2026-12-28\n---\nx'),
    ).toEqual({
      title: 'One: a post',
      description: 'Why',
      date: '2026-12-28',
    });
  });

  it('takes the posts no email has named, newest first', () => {
    const posts = [
      { slug: 'old', date: '2026-12-01' },
      { slug: 'sent', date: '2026-12-28' },
      { slug: 'new', date: '2026-12-29' },
      { slug: 'newest', date: '2027-01-02' },
    ];
    expect(postsToAnnounce(posts, [{ name: 'blog-2026-12-28', text: '- sent\n' }])).toEqual([
      'newest',
      'new',
    ]);
    expect(postsToAnnounce(posts.slice(0, 1), [])).toEqual(['old']);
  });
});
