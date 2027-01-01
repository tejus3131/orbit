// The part of the privacy policy about who can read what (ADR-0054).
import { brand } from '../../lib/brand';
import { LegalSection } from './LegalPage';

export function WhoCanRead(props: { n: string }) {
  return (
    <LegalSection n={props.n} title="Who can read what you write">
      <ul>
        <li>
          <strong>Boards, cards, comments and board chats</strong> — the people with access to that
          board, and the agents they connect.
        </li>
        <li>
          <strong>Open channels</strong> — everybody in the workspace, also without joining.
        </li>
        <li>
          <strong>Private channels</strong> — only the people in them. Someone who is added can read
          what was said before.
        </li>
        <li>
          <strong>Direct messages</strong> — only the people named in the conversation. Nobody can
          be added: with one more person it is a new conversation.
        </li>
      </ul>
      <p>
        The owner of a workspace cannot open a private channel or a direct message they are not in,
        and cannot see that it exists.
      </p>
      <p>
        An AI agent cannot read or write in any channel or direct message, unless the person it
        works for allows exactly that. It can then read what that person can read there, which
        includes what you wrote to them.
      </p>
      <p>
        Messages are encrypted on their way and where they are stored, but not end to end: whoever
        runs the {brand.name} database could technically read them. We do not, unless the law
        obliges us or you ask us for help with it. A notification on your phone or computer shows
        the beginning of a message, and passes through the notification service of your browser or
        device, encrypted.
      </p>
    </LegalSection>
  );
}
