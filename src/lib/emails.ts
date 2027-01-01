// Every email Orbit sends, in one look: a message is words and at most one
// button, and `renderEmail` draws it as HTML and as plain text. No imports, so
// the deploy script can load it in Node (scripts/auth-emails.mjs).
//
// Mail apps know little CSS: tables, inline styles, no `--orb-*` variables. The
// colours below are the tokens written out (src/styles/tokens.css).

/** Who writes: `brand` fits. */
type Sender = { name: string; url: string; contactEmail: string };

type Email = {
  subject: string;
  /** The grey line an inbox shows after the subject. */
  preview: string;
  title: string;
  /** Paragraphs, and lists. */
  body: (string | readonly string[] | Post)[];
  action?: { label: string; href: string };
  /** The link is the point of the email: show it to copy, too. */
  copyLink?: true;
  /** Under the button: what to know before clicking. */
  note?: string;
  /** Why this person got it. */
  reason: string;
  /** Has a link to stop these. */
  news?: true;
};

/** A blog post in an email: the title links to it. */
type Post = { title: string; description: string; href: string };

type RenderedEmail = { subject: string; html: string; text: string };

// Always production: mail apps cannot load an image behind preview's sign-in.
const LOGO = 'https://orbit.tejusgupta.dev/icons/email.png';

/** Stands for each person's own link until the email is sent. */
export const UNSUBSCRIBE = '{{unsubscribe}}';

const FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

const DARK = `
@media (prefers-color-scheme: dark) {
  .page { background: #0a0a09 !important; }
  .card { background: #141413 !important; border-color: #252422 !important; }
  .text { color: #eeedeb !important; }
  .soft, .soft a { color: #a5a4a1 !important; }
}`;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function renderEmail(email: Email, sender: Sender): RenderedEmail {
  const { action, note } = email;
  const h = escapeHtml;
  const paragraph = (text: string) =>
    `<p class="text" style="margin:0 0 16px;font-size:16px;line-height:24px;color:#1b1a18">${h(text)}</p>`;
  const list = (items: readonly string[]) =>
    `<ul class="text" style="margin:0 0 16px;padding:0 0 0 20px;font-size:16px;line-height:24px;color:#1b1a18">${items
      .map((item) => `<li style="margin:0 0 8px">${h(item)}</li>`)
      .join('')}</ul>`;
  const post = ({ title, description, href }: Post) =>
    `<p class="text" style="margin:0 0 20px;font-size:16px;line-height:24px;color:#1b1a18"><a class="text" href="${h(href)}" style="font-weight:600;color:#1b1a18">${h(title)}</a><br><span class="soft" style="font-size:14px;line-height:21px;color:#5c5a56">${h(description)}</span></p>`;
  const small = 'margin:0;font-size:13px;line-height:20px;color:#5c5a56';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${h(email.subject)}</title>
<style>${DARK}
</style>
</head>
<body class="page" style="margin:0;padding:0;background:#f7f6f4">
<div style="display:none;max-height:0;overflow:hidden">${h(email.preview)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f6f4;font-family:${FONT}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="padding:0 0 20px 4px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding:0 8px 0 0"><img src="${LOGO}" width="24" height="24" alt="" style="display:block;border:0"></td>
<td class="text" style="font-size:16px;font-weight:600;color:#1b1a18">${h(sender.name)}</td>
</tr></table>
</td></tr>
<tr><td class="card" style="padding:32px;background:#ffffff;border:1px solid #e6e4e0;border-radius:12px">
<h1 class="text" style="margin:0 0 16px;font-size:22px;line-height:30px;font-weight:600;color:#1b1a18">${h(email.title)}</h1>
${email.body.map((part) => (typeof part === 'string' ? paragraph(part) : 'href' in part ? post(part) : list(part))).join('\n')}
${
  action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr>
<td style="background:#f4d249;border-radius:8px"><a href="${h(action.href)}" style="display:inline-block;padding:12px 20px;font-size:16px;font-weight:600;color:#1b1a18;text-decoration:none">${h(action.label)}</a></td>
</tr></table>`
    : ''
}
${note ? `<p class="soft" style="${small}">${h(note)}</p>` : ''}
${
  action && email.copyLink
    ? `<p class="soft" style="${small};margin-top:12px">If the button does not work, copy this address:<br><a href="${h(action.href)}" style="color:#5c5a56;word-break:break-all">${h(action.href)}</a></p>`
    : ''
}
</td></tr>
<tr><td style="padding:20px 4px 0">
<p class="soft" style="${small}">${h(email.reason)}</p>
<p class="soft" style="${small}"><a href="${h(sender.url)}" style="color:#5c5a56">${h(sender.name)}</a> · <a href="mailto:${h(sender.contactEmail)}" style="color:#5c5a56">${h(sender.contactEmail)}</a>${email.news ? ` · <a href="${UNSUBSCRIBE}" style="color:#5c5a56">Unsubscribe</a>` : ''}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    email.title,
    ...email.body.map((part) =>
      typeof part === 'string'
        ? part
        : 'href' in part
          ? `${part.title}\n${part.description}\n${part.href}`
          : part.map((item) => `- ${item}`).join('\n'),
    ),
    action && `${action.label}: ${action.href}`,
    note,
    `--\n${email.reason}\n${sender.name} · ${sender.url} · ${sender.contactEmail}${email.news ? `\nUnsubscribe: ${UNSUBSCRIBE}` : ''}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { subject: email.subject, html, text };
}

// ── the messages ──────────────────────────────────────────────────────────

const NOT_YOU = 'If this was not you, ignore this email. Nothing happens without the link.';

export const signInEmail = (sender: Sender, link: string): Email => ({
  subject: `Sign in to ${sender.name}`,
  preview: 'Your sign-in link. It works once.',
  title: `Sign in to ${sender.name}`,
  body: ['Use this button on the device and in the browser where you want to sign in.'],
  action: { label: 'Sign in', href: link },
  copyLink: true,
  note: `The link works once, and for a short time. ${NOT_YOU}`,
  reason: `You got this because someone asked to sign in to ${sender.name} with this address.`,
});

export const welcomeEmail = (sender: Sender, link: string): Email => ({
  subject: `Confirm your email for ${sender.name}`,
  preview: 'One click, and your account is ready.',
  title: `Welcome to ${sender.name}`,
  body: ['Confirm that this is your email address, and your account is ready.'],
  action: { label: 'Confirm and sign in', href: link },
  copyLink: true,
  note: `Open it in the browser where you signed up. The link works once, and for a short time. ${NOT_YOU}`,
  reason: `You got this because someone signed up for ${sender.name} with this address.`,
});

export const changeAddressEmail = (sender: Sender, link: string): Email => ({
  subject: `Confirm your new email for ${sender.name}`,
  preview: 'Your address changes once you confirm it.',
  title: 'Confirm your new email address',
  body: ['Your address changes once you confirm it. Until then you sign in with the old one.'],
  action: { label: 'Confirm the change', href: link },
  copyLink: true,
  note: 'If you did not ask for this, do not click, and write to us.',
  reason: `You got this because someone asked to change the address of an account on ${sender.name}.`,
});

export const inviteEmail = (sender: Sender, workspace: string, link: string): Email => ({
  subject: `You're invited to “${workspace}” on ${sender.name}`,
  preview: 'The invitation is open for 7 days.',
  title: `Join “${workspace}”`,
  body: [
    `You are invited to work together in “${workspace}” on ${sender.name}: boards, chat, and AI agents in one place.`,
  ],
  action: { label: 'Accept the invitation', href: link },
  copyLink: true,
  note: 'The invitation is open for 7 days. If you do not know who sent it, ignore this email.',
  reason: `You got this because someone in “${workspace}” invited this address.`,
});

const releaseEmail = (sender: Sender, version: string, news: readonly string[]): Email => ({
  subject: `What's new in ${sender.name} ${version}`,
  preview: news[0] ?? '',
  title: `What's new in ${sender.name}`,
  body: ['It is already there. You do not have to do anything.', news],
  action: { label: `Open ${sender.name}`, href: `${sender.url}/home` },
  news: true,
  reason: `You got this because you have an account on ${sender.name}.`,
});

const policyEmail = (sender: Sender, changes: readonly string[]): Email => ({
  subject: 'Our terms and privacy policy have changed',
  preview: 'What changed, in plain words.',
  title: 'Our terms and privacy policy have changed',
  body: [
    'What changed, in short:',
    changes,
    'If you do not agree, you can delete your account in Orbit under your profile picture, Your data.',
  ],
  action: { label: 'Read the privacy policy', href: `${sender.url}/privacy` },
  note: `The terms are at ${sender.url}/terms.`,
  reason: `You got this because you have an account on ${sender.name}. We send it to everyone.`,
});

const blogEmail = (sender: Sender, posts: readonly Post[]): Email => {
  const [first, ...others] = posts as [Post, ...Post[]];
  return {
    subject: others.length
      ? `${first.title}, and ${others.length} more from the ${sender.name} blog`
      : first.title,
    preview: first.description,
    title: others.length ? `New on the ${sender.name} blog` : first.title,
    body: others.length ? [...posts] : [first.description],
    action: others.length
      ? { label: 'Open the blog', href: `${sender.url}/blog` }
      : { label: 'Read the post', href: first.href },
    news: true,
    reason: `You got this because you have an account on ${sender.name}.`,
  };
};

/** An email of content/emails: its name says the kind, its `- ` lines are the
 *  points. A line that continues a point is indented. In a blog email each
 *  point is the address of a post, and `findPost` knows its title. */
export function newsEmail(
  sender: Sender,
  key: string,
  source: string,
  findPost: (slug: string) => { title: string; description: string } | undefined = () => undefined,
): Email {
  const points = source
    .split(/^- /m)
    .slice(1)
    .map((point) => point.replace(/\s+/g, ' ').trim());
  if (points.length === 0) throw new Error(`${key}: no lines that start with "- "`);
  const release = key.match(/^release-(\d+\.\d+\.\d+)$/);
  if (release) return releaseEmail(sender, release[1]!, points);
  if (/^policy-\d{4}-\d\d-\d\d$/.test(key)) return policyEmail(sender, points);
  if (/^blog-\d{4}-\d\d-\d\d$/.test(key)) {
    return blogEmail(
      sender,
      points.map((slug) => {
        const post = findPost(slug);
        if (!post) throw new Error(`${key}: no post content/blog/${slug}.md`);
        return {
          title: post.title,
          description: post.description,
          href: `${sender.url}/blog/${slug}`,
        };
      }),
    );
  }
  throw new Error(`${key}: name it release-1.2.3, policy-2027-01-31 or blog-2027-01-31`);
}
