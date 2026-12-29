// The release, blog and policy emails in content/emails (ADR-0042).
//
//   node scripts/send-emails.mjs changed <git ref>  names of the emails added or
//                                                   changed since then
//   node scripts/send-emails.mjs show <name…>       their text, as Markdown
//   node scripts/send-emails.mjs test <name…>       one copy to our own address
//   node scripts/send-emails.mjs send <name…>       approve, and send to everyone
//
// It never sees an address: the app sends, this only says what is approved.
// Logs are public, so it prints no numbers of people either.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import { brand } from '../src/lib/brand.ts';
import { newsEmail, renderEmail } from '../src/lib/emails.ts';
import { postFacts } from './release.mjs';

const [mode, ...names] = process.argv.slice(2);
const environment = process.env;
const sender = {
  name: environment.VITE_APP_NAME || brand.name,
  url: environment.VITE_APP_URL || brand.url,
  contactEmail: environment.VITE_CONTACT_EMAIL || brand.contactEmail,
};
const render = (name) =>
  renderEmail(
    newsEmail(sender, name, readFileSync(`content/emails/${name}.md`, 'utf8'), (slug) => {
      const file = `content/blog/${slug}.md`;
      return existsSync(file) ? postFacts(readFileSync(file, 'utf8')) : undefined;
    }),
    sender,
  );

const text = (value) => `'${String(value).replaceAll("'", "''")}'`;

/** Runs one statement and returns its rows. The same way in as the migrations. */
function database(query) {
  const { SUPABASE_PROJECT_REF: ref, SUPABASE_POOLER_HOST: host } = environment;
  const rows = execFileSync(
    'psql',
    ['-XqAt', '-v', 'ON_ERROR_STOP=1', `host=${host} user=postgres.${ref} dbname=postgres`],
    {
      input: `with rows as (${query}) select coalesce(json_agg(rows), '[]') from rows;`,
      env: { ...environment, PGPASSWORD: environment.SUPABASE_DB_PASSWORD, PGSSLMODE: 'require' },
      encoding: 'utf8',
      timeout: 30_000,
    },
  );
  return JSON.parse(rows);
}

async function send(name) {
  const access = environment.CF_ACCESS_CLIENT_ID && {
    'CF-Access-Client-Id': environment.CF_ACCESS_CLIENT_ID,
    'CF-Access-Client-Secret': environment.CF_ACCESS_CLIENT_SECRET,
  };
  // Right after a deploy the version before can still answer, with a page.
  for (let tries = 1; ; tries++) {
    const answer = await fetch(`${sender.url}/api/emails/send?key=${name}`, {
      method: 'POST',
      headers: { Origin: sender.url, ...access },
      signal: AbortSignal.timeout(120_000),
    })
      .then(async (response) => ({ status: response.status, text: await response.text() }))
      .catch(() => ({ status: 'no answer', text: '' }));
    if (answer.text.startsWith('{"more":')) return JSON.parse(answer.text);
    console.log(`${name}: the app is not ready to send (${answer.status})`);
    if (tries === 6) return { more: false, failed: true };
    await sleep(10_000);
  }
}

async function testCopy(name) {
  const { subject, html, text: plain } = render(name);
  // An approved text never changes: some people may have it already.
  const [row] = database(`
    insert into public.news_emails (key, subject, html, plain)
    values (${text(name)}, ${text(subject)}, ${text(html)}, ${text(plain)})
    on conflict (key) do update
      set subject = excluded.subject, html = excluded.html, plain = excluded.plain, tested_at = null
      where public.news_emails.approved_at is null
    returning key`);
  if (!row) return console.log(`${name}: approved before, so it stays as it was`);
  const { more, failed } = await send(name);
  if (failed || !more) throw new Error(`${name}: the test copy was not sent`);
  console.log(`${name}: a test copy is on its way to ${sender.contactEmail}`);
}

async function sendToAll(name) {
  // What is sent is what was read: the same text as in the test copy.
  const { subject, html, text: plain } = render(name);
  const [row] = database(`
    update public.news_emails set approved_at = coalesce(approved_at, now())
     where key = ${text(name)} and tested_at is not null
       and subject = ${text(subject)} and html = ${text(html)} and plain = ${text(plain)}
    returning key`);
  if (!row) throw new Error(`${name}: no test copy of this text went out. Nothing was sent.`);
  for (let failures = 0; ;) {
    const { more, failed } = await send(name);
    if (failed && ++failures === 3)
      throw new Error(`${name}: sending fails. Run this again later.`);
    // A failed one can be taken up again after two minutes.
    if (failed) await sleep(130_000);
    else if (!more) break;
  }
  const [{ left }] = database(
    `select exists (select from public.news_email_people(${text(name)})) as left`,
  );
  console.log(
    left
      ? `::warning title=Not everyone yet::${name}: today's limit is reached. Run "Send emails" again tomorrow; nobody gets it twice.`
      : `${name}: everyone has it`,
  );
}

if (mode === 'changed') {
  // No base means an unusual deploy: naming nothing is the safe answer.
  const files = names[0]
    ? execFileSync(
        'git',
        ['diff', '--name-only', '--diff-filter=AMR', `${names[0]}..HEAD`, '--', 'content/emails'],
        { encoding: 'utf8' },
      )
    : '';
  console.log([...files.matchAll(/content\/emails\/(.+)\.md/g)].map((match) => match[1]).join(' '));
} else {
  for (const name of names) {
    if (!/^[a-z0-9.-]+$/.test(name) || !existsSync(`content/emails/${name}.md`)) {
      throw new Error(`No content/emails/${name}.md`);
    }
    if (mode === 'show') {
      const { subject, text: plain } = render(name);
      console.log(
        `## ✉️ ${subject}\n\nFrom \`content/emails/${name}.md\`\n\n\`\`\`text\n${plain}\n\`\`\`\n`,
      );
    } else if (mode === 'test') await testCopy(name);
    else if (mode === 'send') await sendToAll(name);
    else throw new Error('changed, show, test or send?');
  }
}
