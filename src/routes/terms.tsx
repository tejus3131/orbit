// The terms of service — the standard SaaS set with the acceptable-use
// policy folded in (docs/research/legal-compliance.md). NOT legal advice
// — the maintainer reviews the text before it ships.
import { LegalPage, LegalSection } from '../components/legal/LegalPage';
import { brand } from '../lib/brand';

export default function Terms() {
  return (
    <LegalPage
      title={`Terms of Service — ${brand.name}`}
      description={`The terms governing your use of ${brand.name}: accounts, acceptable use, content ownership, liability, and termination.`}
      path="/terms"
      updated="December 28, 2026"
      lead={`The agreement between you and ${brand.name}: what you can expect from us, and what we expect from you.`}
      inShort={[
        `${brand.name} is free and comes as it is, with no uptime guarantee.`,
        'In return, we record how you use it. Where the law gives you the choice, you can refuse.',
        'What you write is yours. We never use it to train models or for advertising.',
        'Don’t break the law, harm others or attack the service.',
        'You can ask to delete your account at any time.',
      ]}
      contents={[
        'Acceptance and eligibility',
        'Accounts and security',
        'The service',
        'Your content',
        'Acceptable use',
        'Disclaimers',
        'Limitation of liability',
        'Termination and your data',
        'Changes to these terms',
        'Governing law',
      ]}
    >
      <p>
        These terms govern your use of {brand.name}, a realtime kanban board service operated by{' '}
        {brand.legalName}. By creating an account you accept them.
      </p>

      <LegalSection n="1" title="Acceptance and eligibility">
        <p>
          You must be able to form a binding contract (generally 16+; older where your local law
          requires). If you use {brand.name} for an organization, you confirm you may bind it to
          these terms.
        </p>
      </LegalSection>

      <LegalSection n="2" title="Accounts and security">
        <p>
          Sign-in is passwordless (passkeys or one-time email links). You're responsible for the
          devices that hold your passkeys and for the content of your workspaces. Tell us
          immediately at {brand.contactEmail} if you believe an account was compromised.
        </p>
      </LegalSection>

      <LegalSection n="3" title="The service">
        <p>
          {brand.name} is provided free of charge, as is, with no uptime guarantee. Features change;
          we aim to announce breaking changes in the app before they land. We may discontinue the
          service; if so, we'll give reasonable notice and a window to export your data.
        </p>
        <p>
          <strong>In return, we record how you use it.</strong> Pages, clicks, errors, screen
          recordings with all text hidden, and what your agents do are recorded and linked to your
          account, as the <a href="/privacy">privacy policy</a> describes. Use {brand.name} only if
          you are okay with that. Where the law gives you the choice, you can refuse and still use
          the service.
        </p>
      </LegalSection>

      <LegalSection n="4" title="Your content">
        <p>
          You own your boards, cards, comments, and messages. By using the service you grant{' '}
          {brand.name} the limited license needed to store, display, and synchronize that content to
          the collaborators you invite — nothing more. We never use your content to train models or
          for advertising.
        </p>
      </LegalSection>

      <LegalSection n="5" title="Acceptable use">
        <p>You agree not to:</p>
        <ul>
          <li>use the service for unlawful content or to infringe others' rights;</li>
          <li>harass, threaten, or dox other users;</li>
          <li>upload malware or attempt to breach the service's security;</li>
          <li>
            scrape or access the service other than through the app and the documented MCP API with
            your own credentials;
          </li>
          <li>resell or commercialize access to the service without written permission;</li>
          <li>abuse rate limits or attempt to disrupt other users' use of the service.</li>
        </ul>
        <p>
          We may suspend accounts that violate this section — with notice when possible, without it
          where the law or the safety of others requires.
        </p>
      </LegalSection>

      <LegalSection n="6" title="Disclaimers">
        <p>
          THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND, EXPRESS
          OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND
          NON-INFRINGEMENT. We do not warrant the service will be uninterrupted or error-free.
        </p>
      </LegalSection>

      <LegalSection n="7" title="Limitation of liability">
        <p>
          The service is free, and you use it at your own risk. To the maximum extent permitted by
          law, {brand.legalName} is not liable to you for anything arising out of or relating to the
          service, and you can claim no payment of any amount. That includes direct, indirect,
          incidental, special, consequential and punitive damages, lost profits, lost data and lost
          goodwill, and what an agent you connect does. Keep your own copy of anything you cannot
          afford to lose. Nothing here limits liability that cannot be limited by law (e.g. for
          gross negligence or willful misconduct), or rights you have as a consumer that cannot be
          waived.
        </p>
      </LegalSection>

      <LegalSection n="8" title="Termination and your data">
        <p>
          You can ask to delete your account at any time (Home → Your data → Delete account); it is
          deleted 30 days later, and signing in before then cancels the request. Content you added
          to a workspace shared with others belongs to that workspace and stays there under your
          name and photo after you leave or delete your account. The privacy policy describes what
          is erased, what stays and how to ask for your name and photo to be removed. We may suspend
          or terminate accounts for acceptable-use violations. On termination, your right to use the
          service ends.
        </p>
      </LegalSection>

      <LegalSection n="9" title="Changes to these terms">
        <p>
          We may update these terms; material changes are announced in the app before they take
          effect. Continuing to use the service after the effective date means you accept the
          updated terms.
        </p>
      </LegalSection>

      <LegalSection n="10" title="Governing law">
        <p>
          These terms are governed by the laws of the Republic of India, without regard to its
          conflict-of-law rules. Nothing here deprives consumers of the protections of their local
          mandatory law.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
