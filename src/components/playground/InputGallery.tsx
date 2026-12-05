// Extracted from the playground component registry (card #137): the
// Input + Field gallery page. The registry stays a wiring file (L5
// rule 6); the JSX is the registry's, verbatim.
import { Field, Input } from '../ui/Input';
import { Row } from './GalleryParts';

export function InputGallery() {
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
        <div class="h-[38px] w-full max-w-sm animate-pulse rounded-orb-sm bg-orb-bg-2" />
      </Row>
    </>
  );
}
