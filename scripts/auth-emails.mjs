// Gives Supabase Auth our own emails (src/lib/emails.ts) in place of its stock
// ones. Runs in each deploy; the same text twice changes nothing. Supabase
// refuses it on some free projects without their own mail server. The stock
// emails still work then, so a refusal warns and never fails the deploy.
import { changeAddressEmail, renderEmail, signInEmail, welcomeEmail } from '../src/lib/emails.ts';

const { SUPABASE_ACCESS_TOKEN: token, SUPABASE_PROJECT_REF: ref } = process.env;
const sender = {
  name: process.env.VITE_APP_NAME || 'Orbit',
  url: process.env.VITE_APP_URL,
  contactEmail: process.env.VITE_CONTACT_EMAIL,
};
if (!token || !ref || !sender.url || !sender.contactEmail) {
  console.error('SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, VITE_APP_URL, VITE_CONTACT_EMAIL?');
  process.exit(1);
}

const LINK = '{{ .ConfirmationURL }}';
const emails = {
  magic_link: signInEmail(sender, LINK),
  // Orbit has no passwords: this link signs in too.
  recovery: signInEmail(sender, LINK),
  confirmation: welcomeEmail(sender, LINK),
  email_change: changeAddressEmail(sender, LINK),
};

const settings = {};
for (const [kind, email] of Object.entries(emails)) {
  const { subject, html } = renderEmail(email, sender);
  settings[`mailer_subjects_${kind}`] = subject;
  settings[`mailer_templates_${kind}_content`] = html;
}

const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth`, {
  method: 'PATCH',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(settings),
  signal: AbortSignal.timeout(20_000),
}).catch((error) => ({ ok: false, status: error.name, json: async () => null }));

if (response.ok) console.log(`Auth emails set: ${Object.keys(emails).join(', ')}`);
else {
  const answer = await response.json().catch(() => null);
  console.log(
    `::warning title=Auth emails not set::Supabase answered ${response.status} ${answer?.message ?? ''}. Sign-in emails keep the text they had.`,
  );
}
