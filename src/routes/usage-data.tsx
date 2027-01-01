// What Orbit records about its use, why, and how to say no, in plain words
// (ADR-0044). The welcome page and the question link here; the privacy policy is
// the full text. The switch here is the same answer as in Your data.
import { PublicFooter } from '../components/PublicFooter';
import { ContentPage, Facts, InShort } from '../components/public/ContentPage';
import { TrackingSwitch } from '../components/TrackingSwitch';
import { brand } from '../lib/brand';
import { accountPath, PRIVACY } from '../lib/nav/addresses';
import { SeoHead } from '../lib/seo';

export default function UsageData() {
  return (
    <>
      <SeoHead
        title={`What we record — ${brand.name}`}
        description={`What ${brand.name} records about how it is used, why, what it never records, and how to say no.`}
        path="/usage-data"
      />
      <ContentPage
        title="What we record, and why"
        lead={`${brand.name} is a personal project, not a business. We ask to see how you use it for one reason: to make it better.`}
      >
        <InShort
          points={[
            'You choose. Everything works the same if you say no.',
            'We never record what you write.',
            'We never sell it, and there are no ads.',
            'Delete your account, and it is deleted too.',
          ]}
        />

        <h2>If you say yes</h2>
        <p>
          This is linked to your account and your display name, on every device you sign in on. The
          name tells us who met a problem, so we can help.
        </p>
        <Facts
          rows={[
            {
              name: 'What you do',
              text: 'The pages you open, what you click, and actions such as creating a card or searching.',
            },
            {
              name: 'How it looked',
              text: 'A recording of the screen with all text, fields and pictures hidden. It shows the layout and where things moved.',
            },
            {
              name: 'What went wrong',
              text: 'Errors, slow pages, and buttons that did nothing.',
            },
            {
              name: 'What your agents do',
              text: 'Which tool an agent called, for which board and card, how long it took and whether it worked.',
            },
            {
              name: 'What you use',
              text: 'Your kind of device and browser, and roughly where you are.',
            },
          ]}
        />

        <h2>What we never record</h2>
        <ul>
          <li>Cards, comments, chat messages and searches</li>
          <li>The names of your boards</li>
          <li>Your email address or invite links</li>
          <li>What your agents send or receive</li>
        </ul>

        <h2>What we do with it</h2>
        <p>
          We look for what is broken, slow or hard to find, and fix that first. Usage records are
          kept for up to a year and screen recordings for up to 30 days, with PostHog, the service
          that stores them for us. Nobody else gets them.
        </p>

        <h2>If you say no</h2>
        <p>
          We only count how often things are used, without knowing by whom. We may ask you again
          later: in India and the United States after a day, then less and less often, and in the
          end every second week. Elsewhere after six months.
        </p>

        <h2>Change your answer</h2>
        <TrackingSwitch />
        <p>
          It is also in <a href={accountPath('data')}>Your data</a>, where you can export everything
          and delete your account. The full text is in the <a href={PRIVACY}>privacy policy</a>.
        </p>
      </ContentPage>
      <PublicFooter />
    </>
  );
}
