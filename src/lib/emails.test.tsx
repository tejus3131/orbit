import { describe, expect, it } from 'vitest';

import { inviteEmail, renderEmail, signInEmail } from './emails';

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
