// The board's name and description, in its settings.
import { Show, createSignal } from 'solid-js';

import { renderMarkdown } from '../../../lib/markdown';
import { namedAddress } from '../../../lib/orbit-links';
import { refusedOffline } from '../../OfflineToast';
import { Button } from '../../ui/Button';
import { Icon } from '../../ui/Icon';
import { Field, Input } from '../../ui/Input';
import { SectionTitle } from '../../ui/SectionTitle';
import { SmartTextarea } from '../SmartTextarea';

const DESCRIPTION_MAX = 4000;

export function BoardDetails(props: {
  board: { name: string; description: string };
  canEdit: boolean;
  onRename: (name: string) => void;
  onDescribe: (description: string) => void;
}) {
  const [nameDraft, setNameDraft] = createSignal<string | null>(null);
  // null means "not editing": the rendered text shows instead.
  const [descriptionDraft, setDescriptionDraft] = createSignal<string | null>(null);
  const name = () => nameDraft() ?? props.board.name;
  const nameChanged = () => name().trim() !== '' && name().trim() !== props.board.name;
  const description = () => descriptionDraft() ?? props.board.description;
  const tooLong = () => description().length > DESCRIPTION_MAX;
  const editDescription = () => setDescriptionDraft(props.board.description);
  const saveDescription = () => {
    if (tooLong()) return;
    // Offline the editor stays open with what was typed (ADR-0026).
    if (refusedOffline()) return;
    if (descriptionDraft() !== null && descriptionDraft() !== props.board.description) {
      props.onDescribe(descriptionDraft()!);
    }
    setDescriptionDraft(null);
  };

  return (
    <>
      <section>
        <SectionTitle>Details</SectionTitle>
        <Show when={props.canEdit} fallback={<p class="text-orb-base">{props.board.name}</p>}>
          <form
            class="flex items-end gap-orb-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (nameChanged()) props.onRename(name().trim());
              setNameDraft(null);
            }}
          >
            <div class="min-w-0 flex-1">
              <Field label="Name">
                <Input value={name()} maxlength={80} onInput={setNameDraft} />
              </Field>
            </div>
            <Show when={nameChanged()}>
              <Button type="submit">Save</Button>
            </Show>
          </form>
        </Show>
      </section>

      <section>
        <Show
          when={descriptionDraft() !== null || props.board.description || !props.canEdit}
          fallback={
            <span class="-ml-orb-2 block">
              <Button variant="ghost" onClick={editDescription}>
                <Icon name="plus" />
                Add a description
              </Button>
            </span>
          }
        >
          <SectionTitle
            actions={
              <Show when={props.canEdit && descriptionDraft() === null}>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Edit description"
                  onClick={editDescription}
                >
                  Edit
                </Button>
              </Show>
            }
          >
            Description
          </SectionTitle>
          <Show
            when={descriptionDraft() !== null}
            fallback={
              <Show
                when={props.board.description}
                fallback={<p class="text-orb-md text-orb-text-2">No description</p>}
              >
                <div
                  class="prose-card text-orb-base"
                  // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
                  innerHTML={renderMarkdown(props.board.description, { nameOf: namedAddress })}
                />
              </Show>
            }
          >
            <form
              class="flex flex-col gap-orb-2"
              onSubmit={(event) => {
                event.preventDefault();
                saveDescription();
              }}
            >
              <SmartTextarea
                value={description()}
                onInput={setDescriptionDraft}
                members={[]}
                teams={[]}
                cards={[]}
                crossCards={[]}
                rows={5}
                autofocus
                onSend={saveDescription}
                placeholder="What is this board for?"
                actions={
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setDescriptionDraft(null)}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" disabled={tooLong()}>
                      Save
                    </Button>
                  </>
                }
              />
              <Show when={tooLong()}>
                <p role="alert" class="text-orb-sm text-orb-danger">
                  {`At most ${DESCRIPTION_MAX} characters. This has ${description().length}.`}
                </p>
              </Show>
            </form>
          </Show>
        </Show>
      </section>
    </>
  );
}
