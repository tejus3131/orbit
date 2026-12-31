// The open card's links and its claim: see them, add or remove a link, and
// free a card whose agent is gone.
import { Show } from 'solid-js';

import type { CardMark } from '../../../lib/card-links';
import { Button } from '../../ui/Button';
import { Property } from '../../ui/Property';
import { ClaimMark, useLiveClaim } from '../CardMarks';
import { LinkPicker, linkProblem } from '../LinkPicker';

import type { CardView } from '../../../lib/boards';

export function CardLinksRow(props: {
  card: CardView | undefined;
  cards: CardView[];
  canEdit: boolean;
  onMark: (change: CardMark) => void;
}) {
  const claim = useLiveClaim(() => props.card?.claim);
  // A card still being created has no row to hang a link on yet.
  const editable = () => props.canEdit && Boolean(props.card?.number);
  const add = (url: string) => {
    // A finished card may share its link with an open one.
    const problem = linkProblem(url, props.card?.resolved_at ? [] : props.cards, props.card?.id);
    if (!problem) props.onMark({ link: { url } });
    return problem;
  };

  return (
    <>
      <Show when={editable() || (props.card?.links?.length ?? 0) > 0}>
        <Property label="Links">
          <LinkPicker
            links={props.card?.links ?? []}
            canEdit={editable()}
            onAdd={add}
            onRemove={(url) => props.onMark({ unlink: url })}
          />
        </Property>
      </Show>
      <Show when={claim()}>
        {(held) => (
          <Property label="Working">
            <ClaimMark claim={held()} />
            <Show when={editable()}>
              <Button
                variant="ghost"
                size="sm"
                title="Let another agent take this card"
                onClick={() => props.onMark({ release: true })}
              >
                Release
              </Button>
            </Show>
          </Property>
        )}
      </Show>
    </>
  );
}
