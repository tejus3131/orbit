// `/m/:message`: the address in a message's chip. It finds the conversation and
// opens it on that message: a board's chat, or the comments of a card.
import type { RouteProps } from '@solidjs/router';

import { ByAddress, ToCanonical } from '../../components/frame/ByAddress';
import { messageHref, messagePlace } from '../../lib/nav/message-place';

export default function MessageEntry(props: RouteProps<'/m/:messageId'>) {
  return (
    <ByAddress
      id={props.params.messageId}
      lookup={messagePlace}
      missing="This message doesn't exist, or you can't see it."
    >
      {(place) => <ToCanonical to={messageHref(props.params.messageId, place())} />}
    </ByAddress>
  );
}
