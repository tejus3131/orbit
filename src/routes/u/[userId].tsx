// `/u/:user`: the old person address, and what name chips link to. It goes on
// to that account's person page in the current workspace.
import { useNavigate, type RouteProps } from '@solidjs/router';
import { Show, createEffect } from 'solid-js';

import { createBlockRead } from '../../components/home/Block';
import { PersonPage } from '../../components/profile/PersonPage';
import { personPath } from '../../lib/nav/addresses';
import { personOf } from '../../lib/nav/resolve';

export default function UserForward(props: RouteProps<'/u/:userId'>) {
  const navigate = useNavigate();
  const person = createBlockRead(
    () => props.params.userId,
    (id) => personOf(id),
  );
  createEffect(
    () => person.data(),
    (id) => {
      if (id) navigate(personPath(id), { replace: true });
    },
  );
  // No person to go to (offline with nothing saved, or not visible): the
  // person page says which.
  return (
    <Show when={person.failed() || (person.settled() && !person.data())}>
      <PersonPage userId={props.params.userId} />
    </Show>
  );
}
