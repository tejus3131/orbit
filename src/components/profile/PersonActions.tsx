// What you can do from a person's page: write to them, or, on your own page,
// change it. The rest sits in the menu.
import { useNavigate } from '@solidjs/router';
import { Show, createMemo } from 'solid-js';

import { getMe } from '../../lib/auth';
import { copyLink } from '../../lib/copy-link';
import { openDirect } from '../../lib/conversations/api';
import { refreshConversations } from '../../lib/conversations/store';
import { errorMessage } from '../../lib/error-message';
import { accountPath, conversationPath, personPath } from '../../lib/nav/addresses';
import type { PublicProfile } from '../../lib/profile-view';
import { showToast } from '../../lib/toasts';
import { refusedOffline } from '../OfflineToast';
import { Button, buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';

export function PersonActions(props: {
  person: PublicProfile;
  personId?: string;
  /** Where they can be written to. */
  workspaceId?: string;
}) {
  const navigate = useNavigate();
  const me = createMemo(() => getMe());
  const link = () =>
    window.location.origin +
    (props.personId ? personPath(props.personId) : `/u/${props.person.id}`);
  const message = async () => {
    if (refusedOffline()) return;
    try {
      const id = await openDirect(props.workspaceId!, [props.personId!]);
      await refreshConversations().catch(() => {});
      navigate(conversationPath(id, props.workspaceId));
    } catch (error) {
      showToast({
        message: errorMessage(error, 'Could not open the conversation.'),
        tone: 'danger',
      });
    }
  };
  return (
    <>
      <Show when={props.personId && props.workspaceId && me() && me()!.id !== props.person.id}>
        <Button onClick={() => void message()}>Message</Button>
      </Show>
      <Show
        when={me()?.id === props.person.id}
        fallback={
          <Show when={props.person.email}>
            {(email) => (
              <a href={`mailto:${email()}`} class={buttonClass('secondary')}>
                Email
              </a>
            )}
          </Show>
        }
      >
        <a href={accountPath('profile')} class={buttonClass('secondary')}>
          Edit profile
        </a>
      </Show>
      <Menu
        variant="ghost"
        label="More about this person"
        button={<Icon name="dots-three" />}
        items={[
          { label: 'Copy link', icon: 'link', onSelect: () => void copyLink(link()) },
          ...(props.person.email
            ? [
                {
                  label: 'Copy email address',
                  onSelect: () => void copyLink(props.person.email!, 'Email address copied'),
                },
              ]
            : []),
        ]}
      />
    </>
  );
}
