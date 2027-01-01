// The privacy policy — GDPR Art. 13's information duty, structured as
// the research doc prescribes (docs/research/legal-compliance.md):
// identity, purposes with lawful bases, recipients, transfers, retention,
// rights, complaint right. Linked at signup. NOT legal advice — the
// maintainer reviews the text before it ships.
import { WhoCanRead } from '../components/legal/WhoCanRead';
import { LegalPage, LegalSection } from '../components/legal/LegalPage';
import { Facts } from '../components/public/ContentPage';
import { TrackingSwitch } from '../components/TrackingSwitch';
import { brand } from '../lib/brand';
import { USAGE_DATA } from '../lib/nav/addresses';

export default function PrivacyPolicy() {
  return (
    <LegalPage
      title={`Privacy Policy — ${brand.name}`}
      description={`How ${brand.name} handles your personal data: what we collect, why, what we record about your use, who receives it, how long we keep it, and your rights.`}
      path="/privacy"
      updated="January 2, 2027"
      lead={`What personal data we collect when you use ${brand.name}, why, who receives it, and the rights you have.`}
      inShort={[
        `${brand.name} is a personal project, not a business. It is free, shows no ads, and never sells your data.`,
        'If you say yes, we record how you use it, linked to your account and your display name, to make it better. If you say no, everything still works.',
        'What you write is never sent to analytics.',
        'Direct messages and private channels are only for the people in them. Workspace owners cannot read them. An AI agent can read them only if a person in them allowed their own agent to. When somebody in them puts the link of a message into another conversation, everyone there can read that one message.',
        'You can export your data, delete your account and turn recording off yourself.',
        'Usage records are kept for up to a year, screen recordings for up to 30 days. Deleting your account deletes them too.',
      ]}
      contents={[
        'Who we are',
        'What we collect and why',
        'Who can read what you write',
        'Who receives your data (subprocessors)',
        'International transfers',
        'How long we keep data',
        'Your rights',
        'Complaints',
        'Cookies',
        'Changes',
      ]}
    >
      <p>
        This policy explains what personal data {brand.name} ({brand.legalName}, the data
        controller) collects when you use {brand.name}, why we process it, and the rights you have.
        {brand.name} is a personal project, not a business: it is free, it shows no ads, and your
        data is never sold. With your yes we record how you use it, in detail and linked to your
        account, and use that only to make {brand.name} better. You can refuse and use everything
        all the same. <a href={USAGE_DATA}>What we record, in plain words</a>.
      </p>

      <LegalSection n="1" title="Who we are">
        <p>
          The controller is {brand.legalName}. Contact:{' '}
          <a href={`mailto:${brand.contactEmail}`}>{brand.contactEmail}</a>. For privacy-specific
          requests, use the same address — it reaches the maintainer directly.
        </p>
      </LegalSection>

      <LegalSection n="2" title="What we collect and why">
        <p>The data falls into four groups:</p>
        <Facts
          rows={[
            {
              name: 'Account data',
              text: (
                <>
                  <p>
                    Your email address, display name, optional avatar, theme and status preferences,
                    and the workspaces/boards/cards you create.
                  </p>
                  <p>
                    Purpose: providing the service you signed up for. Lawful basis:{' '}
                    <em>performance of a contract</em> (GDPR Art. 6(1)(b)) — the account is the
                    service.
                  </p>
                </>
              ),
            },
            {
              name: <>How you use {brand.name}</>,
              text: (
                <>
                  <p>
                    The pages you open, what you click and where, the actions you take (such as
                    creating or moving a card), how fast pages load, the errors you meet, your
                    device, browser and approximate location, and recordings of your screen in{' '}
                    {brand.name}. In recordings all text, fields and images are hidden: they show
                    layout and movement. We ask when you create your account, and the answer is up
                    to you. With a yes, all of this is linked to your account and your display name,
                    on every device you sign in on, and so are the requests our servers answer for
                    you. We send the name so that we can tell who met a problem. Without a yes, we
                    only count use, without cookies, an id or a recording. After a no we may ask
                    again: in India and the United States after a day, then less and less often, and
                    in the end every second week; elsewhere after six months.
                  </p>
                  <p>
                    Purpose: finding problems and deciding what to improve. Lawful basis:{' '}
                    <em>consent</em> (Art. 6(1)(a)) for what is linked to you and stored on your
                    device, and <em>legitimate interest</em> (Art. 6(1)(f)) for the anonymous
                    counts.
                  </p>
                </>
              ),
            },
            {
              name: 'What your agents do',
              text: (
                <>
                  <p>
                    For each request of an AI agent you connect: the tool it called, when, how long
                    it took, whether it worked or was refused, the name of the app it runs in, the
                    connection and the workspace. With your yes to being recorded, it is also linked
                    to your account and to the board and card it was about, and says which options
                    the agent used, never their values.
                  </p>
                  <p>
                    Lawful basis: <em>legitimate interest</em> in running the agent service and
                    keeping it safe, and <em>consent</em> for what is linked to you.
                  </p>
                </>
              ),
            },
            {
              name: 'Logs, traces and security',
              text: (
                <>
                  <p>
                    For each request to our servers: the kind of page or action, the time, the
                    duration, the result, your country and, where we know it, your account id. Our
                    hosting providers also process IP addresses to limit abuse and detect incidents.
                  </p>
                  <p>
                    Lawful basis: <em>legitimate interest</em> in keeping the service available and
                    secure.
                  </p>
                </>
              ),
            },
          ]}
        />
        <h3>What we never send to analytics or logs</h3>
        <ul>
          <li>the text of your cards, comments, chat messages and searches;</li>
          <li>the names of your boards;</li>
          <li>your email address, passwords or tokens;</li>
          <li>invite links;</li>
          <li>what your agents send or receive.</li>
        </ul>
        <p>
          We never sell any of it, and we share it only with the companies below, who work for us.
        </p>
      </LegalSection>

      <WhoCanRead n="3" />

      <LegalSection n="4" title="Who receives your data (subprocessors)">
        <p>We use a small set of processors, each bound by a data-processing agreement:</p>
        <ul>
          <li>
            <strong>Supabase</strong> (database, authentication, file storage) — stores account and
            content data.
          </li>
          <li>
            <strong>Cloudflare</strong> (hosting, CDN, DDoS protection) — serves the application.
          </li>
          <li>
            <strong>PostHog Cloud US</strong> (analytics, recordings, logs and traces) — receives
            the usage, agent and log records described above and, with your yes, your display name.
          </li>
          <li>
            <strong>Resend</strong> (email) — sends invite and sign-in emails when you request them,
            changes to our terms and this policy, and news about {brand.name} unless you turn it off
            (your profile picture → Notifications).
          </li>
        </ul>
        <p>
          Ask us at {brand.contactEmail} for the current list with each vendor's transfer mechanism.
        </p>
      </LegalSection>

      <LegalSection n="5" title="International transfers">
        <p>
          The database and the files are stored in South Korea (Supabase, Seoul). Cloudflare serves
          the app from its network around the world, and PostHog keeps usage records in the United
          States. Where personal data leaves the EEA/UK: Cloudflare, PostHog, and Resend are
          certified under the EU–US Data Privacy Framework; Supabase relies on Standard Contractual
          Clauses. You can request the current transfer documentation for any vendor at{' '}
          {brand.contactEmail}.
        </p>
      </LegalSection>

      <LegalSection n="6" title="How long we keep data">
        <p>
          Account data is kept while your account exists. When you ask to delete your account, it is
          deleted 30 days later; signing in during those 30 days cancels the request. Deleting it
          erases your email address, sign-in methods, devices, preferences and agent connections,
          and removes the workspaces where you are the only member. What you added to workspaces
          shared with others (cards, comments, messages, files and history) stays with the
          workspace, under your name and photo, so that its record stays whole. The same applies
          when you leave a workspace. You can ask us to remove your name and photo from it. If you
          sign up again with the same email after the deletion, you start as a new person. Residual
          copies in encrypted database backups age out within 30 days of deletion.
        </p>
        <p>
          A file you add to a card, comment or message can be opened by the people who can see it
          there. It is deleted when its message is deleted or when it is taken off the card. A file
          you added but never sent is deleted after a day.
        </p>
        <p>
          When someone writes a web link, our server opens that page to show its title. The site
          sees our server, not you, and is not told who asked. We keep the title for a day, and your
          browser keeps it for a week.
        </p>
        <p>
          Usage and agent records are kept for up to one year, screen recordings for up to 30 days,
          and logs and traces for up to 30 days. When your account is deleted, we also have the
          usage records and recordings linked to it deleted, which can take a few weeks. Logs and
          traces age out on their own. What you agreed to, and when, is kept with your account and
          goes with it.
        </p>
      </LegalSection>

      <LegalSection n="7" title="Your rights">
        <p>
          You have the rights GDPR grants: access, rectification, erasure, restriction, portability,
          and objection. You can withdraw your consent to being recorded at any time, below or in
          your profile picture → Your data; it holds on all your devices, and what was recorded
          before stays lawful. You must be 18 or older to use {brand.name}, and we do not knowingly
          keep data about anyone younger. Two more are self-service:
        </p>
        <ul>
          <li>
            <strong>Export</strong> — your profile picture → Your data → "Export my data" downloads
            a machine-readable copy (JSON): your account, your memberships, and the boards, lists
            and cards you can see. Comments, messages and files are not in it yet; email us and we
            send you yours.
          </li>
          <li>
            <strong>Erasure</strong> — your profile picture → Your data → "Delete account" schedules
            the deletion 30 days out. What is erased and what stays with shared workspaces is
            described above; email us to have your name and photo removed from content that stays.
          </li>
        </ul>
        <p>
          For everything else — or if the self-service flows don't cover your case — email{' '}
          <a href={`mailto:${brand.contactEmail}`}>{brand.contactEmail}</a>. We answer within one
          month.
        </p>
      </LegalSection>

      <LegalSection n="8" title="Complaints">
        <p>
          You have the right to lodge a complaint with your local data-protection authority. In the
          EU, find yours at{' '}
          <a
            href="https://edpb.europa.eu/about-edpb/about-edpb/members_en"
            rel="noreferrer"
            target="_blank"
          >
            edpb.europa.eu
          </a>
          ; in the UK, the ICO (ico.org.uk). We'd appreciate hearing from you first — we fix things.
        </p>
      </LegalSection>

      <LegalSection n="9" title="Cookies">
        <p>
          {brand.name} always sets the cookies it needs to work: your sign-in session, your
          workspace choice and your theme. Once you accept being recorded, PostHog also keeps an id
          in a cookie, and your answer stays in this browser's storage and on your account. There
          are no advertising cookies.
        </p>
        <TrackingSwitch />
      </LegalSection>

      <LegalSection n="10" title="Changes">
        <p>
          When this policy changes in a way that matters, the app asks you to agree to it before you
          go on. The effective date above always reflects the current version.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
