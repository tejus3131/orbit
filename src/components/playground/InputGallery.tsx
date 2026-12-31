// Extracted from the playground component registry (card #137): the
// Input + Field gallery page. The registry stays a wiring file (L5
// rule 6); the JSX is the registry's, verbatim.
import { For, createSignal } from 'solid-js';

import { PrioritySelect } from '../board/PrioritySelect';
import { ChipRemove } from '../ui/ChipRemove';
import { Checkbox, Radio, Switch } from '../ui/Choice';
import { EntityChip } from '../ui/EntityChip';
import { Skeleton } from '../ui/Feedback';
import { Field, Input, Textarea } from '../ui/Input';
import { Picker } from '../ui/Picker';
import { Property, PropertyList } from '../ui/Property';
import { Select } from '../ui/Select';
import { Row } from './GalleryParts';

export function InputGallery() {
  const [role, setRole] = createSignal('member');
  const [on, setOn] = createSignal(true);
  const [loud, setLoud] = createSignal('mentions');
  const [priority, setPriority] = createSignal('high');
  const [basket, setBasket] = createSignal(['Apple', 'Pear', 'Plum']);
  const [fruit, setFruit] = createSignal(['Pear']);
  const toggle = (name: string) =>
    setFruit((now) => (now.includes(name) ? now.filter((n) => n !== name) : [...now, name]));
  return (
    <>
      <Row label="States — empty, filled, focus, invalid (error), disabled">
        <div class="grid w-full max-w-sm grid-cols-1 gap-3">
          <Field label="Empty">
            <Input placeholder="Type something…" />
          </Field>
          <Field label="Filled">
            <Input value="Renaming surfaces" onInput={() => {}} />
          </Field>
          <Field label="Error" hint="Names must be unique in the workspace.">
            <Input value="design" invalid />
          </Field>
          <Field label="Disabled">
            <Input value="not now" disabled />
          </Field>
        </div>
      </Row>
      <Row label="Loading — the cold-path skeleton (never on a warm open)">
        <Skeleton class="h-8 w-full max-w-sm" />
      </Row>
      <Row label="Textarea and select">
        <div class="grid w-full max-w-sm gap-3">
          <Field label="Description">
            <Textarea placeholder="What is this card about?" />
          </Field>
          <Field label="Role">
            <Select
              value={role()}
              onChange={setRole}
              options={[
                { value: 'member', label: 'Member' },
                { value: 'admin', label: 'Admin' },
              ]}
            />
          </Field>
        </div>
      </Row>
      <Row label="Facts and their controls — one left edge, quiet until the pointer is on them">
        <div class="w-full max-w-sm rounded-orb-md bg-orb-surface p-orb-4">
          <PropertyList>
            <Property label="Role">
              <Select
                quiet
                aria-label="Role"
                value={role()}
                onChange={setRole}
                options={[
                  { value: 'member', label: 'Member' },
                  { value: 'admin', label: 'Admin' },
                ]}
              />
            </Property>
            <Property label="Priority">
              <PrioritySelect value={priority()} canEdit onChange={setPriority} />
            </Property>
            <Property label="Fruit">
              <For each={fruit()}>
                {(name) => (
                  <EntityChip entity={{ kind: 'tag', label: name, hue: 3 }}>
                    <ChipRemove label={`Remove ${name}`} onRemove={() => toggle(name)} />
                  </EntityChip>
                )}
              </For>
              <Picker
                label="Add a fruit"
                compact={fruit().length > 0}
                placeholder="Find or add a fruit…"
                empty="No fruit"
                options={basket().map((name) => ({ id: name, label: name }))}
                chosen={fruit()}
                onToggle={toggle}
                createLabel={(typed) => (basket().includes(typed) ? null : `Add ${typed}`)}
                onCreate={(typed) => {
                  if (typed.length > 12) return 'At most 12 letters.';
                  setBasket([...basket(), typed]);
                  toggle(typed);
                  return null;
                }}
              />
            </Property>
          </PropertyList>
        </div>
      </Row>
      <Row label="Checkbox, radio, switch">
        <Checkbox label="Done sound" checked={on()} onChange={setOn} />
        <Switch label="Shortcuts" checked={on()} onChange={setOn} />
        <Radio name="loud" label="All" checked={loud() === 'all'} onChange={() => setLoud('all')} />
        <Radio
          name="loud"
          label="Mentions"
          checked={loud() === 'mentions'}
          onChange={() => setLoud('mentions')}
        />
        <Checkbox label="Disabled" checked={false} disabled onChange={() => {}} />
      </Row>
    </>
  );
}
