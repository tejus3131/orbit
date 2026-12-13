import { For } from 'solid-js';

import { Avatar } from '../ui/Avatar';
import { Badge } from '../ui/Badge';
import { EntityChip, type Entity } from '../ui/EntityChip';
import { Skeleton, Spinner } from '../ui/Feedback';
import { Row, ThemePair } from './GalleryParts';

const ENTITIES: Entity[] = [
  { kind: 'person', label: 'Asha Rao' },
  { kind: 'team', label: 'Design' },
  { kind: 'card', label: '#12 Ship the redesign' },
  { kind: 'board', label: 'Roadmap' },
  { kind: 'list', label: 'Doing' },
  { kind: 'tag', label: 'needs-review', hue: 3 },
  { kind: 'priority', level: 'low' },
  { kind: 'priority', level: 'medium' },
  { kind: 'priority', level: 'high' },
  { kind: 'priority', level: 'urgent' },
];

export function BadgeGallery() {
  return (
    <>
      <Row label="Badges — accent for counts, fixed colours for tags">
        <ThemePair>
          {() => (
            <div class="flex flex-wrap gap-2">
              <Badge>3</Badge>
              <Badge>New</Badge>
              <For each={[1, 2, 3, 4, 5, 6, 7, 8] as const}>
                {(hue) => <Badge hue={hue}>tag {hue}</Badge>}
              </For>
            </div>
          )}
        </ThemePair>
      </Row>
      <Row label="Entity chips — one look for the same thing everywhere">
        <For each={ENTITIES}>{(entity) => <EntityChip entity={entity} />}</For>
        <EntityChip entity={{ kind: 'card', label: '#7 A link' }} href="/playground" />
      </Row>
      <Row label="Avatars">
        <Avatar name="Asha Rao" size={20} />
        <Avatar name="Ben Okafor" />
        <Avatar name="Mei" size={32} />
      </Row>
      <Row label="Waiting — spinner after a second, skeleton on a cold load">
        <Spinner />
        <div class="grid w-64 gap-2">
          <Skeleton />
          <Skeleton class="h-4 w-2/3" />
        </div>
      </Row>
    </>
  );
}
