import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { inviteEmail, newsEmail, renderEmail, signInEmail, UNSUBSCRIBE } from './emails';

const sender = { name: 'Orbit', url: 'https://orbit.test', contactEmail: 'help@orbit.test' };

describe('emails', () => {
  it('shows the name of a workspace as text, never as markup', () => {
    const name = '<img src=x onerror=alert(1)>"';
    const { html, text } = renderEmail(inviteEmail(sender, name, 'https://orbit.test/i/1'), sender);
    expect(html).not.toContain('<img src=x');
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.querySelector('h1')?.textContent).toBe(`Join “${name}”`);
    expect(page.querySelectorAll('img')).toHaveLength(1);
    expect(text).toContain(name);
  });

  it('says the same in plain text: the words, the link and who to write to', () => {
    const { text } = renderEmail(signInEmail(sender, 'https://orbit.test/x?a=1&b=2'), sender);
    expect(text).toContain('Sign in: https://orbit.test/x?a=1&b=2');
    expect(text).toContain('help@orbit.test');
    expect(text).not.toMatch(/[<>]/);
  });

  it('leaves the place where Supabase puts its link as it is', () => {
    const { html } = renderEmail(signInEmail(sender, '{{ .ConfirmationURL }}'), sender);
    expect(html).toContain('<a href="{{ .ConfirmationURL }}"');
  });
});

describe('emails about releases and policies', () => {
  it('reads the points, and offers to stop only the news', () => {
    const release = newsEmail(sender, 'release-1.2.0', '- One\n  goes on\n- Two\n');
    const { html, text } = renderEmail(release, sender);
    expect(text).toContain('- One goes on\n- Two');
    expect(html).toContain(UNSUBSCRIBE);
    expect(text).toContain(UNSUBSCRIBE);
    const policy = renderEmail(newsEmail(sender, 'policy-2030-01-31', '- One'), sender);
    expect(policy.html + policy.text).not.toContain(UNSUBSCRIBE);
  });

  it('names one post in the subject, and links every title of several', () => {
    const find = (slug: string) =>
      slug === 'none' ? undefined : { title: `About ${slug}`, description: `Why ${slug}` };
    const email = (source: string) =>
      renderEmail(newsEmail(sender, 'blog-2030-01-31', source, find), sender);
    const one = email('- a');
    expect(one.subject).toBe('About a');
    expect(one.text).toContain('Read the post: https://orbit.test/blog/a');
    const two = email('- a\n- b');
    expect(two.subject).toBe('About a, and 1 more from the Orbit blog');
    expect(two.html).toContain('href="https://orbit.test/blog/b"');
    expect(two.text).toContain('About b\nWhy b\nhttps://orbit.test/blog/b');
    expect(two.html).toContain(UNSUBSCRIBE);
    expect(() => email('- none')).toThrow('no post content/blog/none.md');
  });

  it('refuses a name or a text it does not understand', () => {
    expect(() => newsEmail(sender, 'hello', '- One')).toThrow('release-1.2.3');
    expect(() => newsEmail(sender, 'release-1.2.0', 'One')).toThrow('no lines');
  });

  // A changed policy without an email would go unnoticed.
  it.each(['terms', 'privacy'])('has an email for the last change of the %s', (page) => {
    const [, month, day, year] = readFileSync(`src/routes/${page}.tsx`, 'utf8').match(
      /updated="(\w+) (\d+), (\d+)"/,
    )!;
    const date = new Date(`${month} ${day}, ${year} UTC`).toISOString().slice(0, 10);
    expect(existsSync(`content/emails/policy-${date}.md`)).toBe(true);
  });
});
