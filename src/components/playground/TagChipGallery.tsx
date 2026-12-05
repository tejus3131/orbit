// Extracted from the playground component registry (card #137): the
// TagChip gallery page — the chips Row only. The seeded store
// (FixtureContext) stays registry-side so a component module never
// imports from the routes layer; the registry wraps this panel in it.
// The registry stays a wiring file (L5 rule 6); the JSX is the
// registry's, verbatim.
import { TagChip } from '../TagChip';
import { Row } from './GalleryParts';

export function TagChipGallery() {
  return (
    <Row label="The REAL component — names resolve from the entity store via selectors">
      <TagChip tagId="orb-fixture-tag-1" fallbackName="design" />
      <TagChip tagId="orb-fixture-tag-2" fallbackName="backend" />
      <TagChip tagId="orb-fixture-tag-3" fallbackName="needs-review" />
      <TagChip tagId="orb-fixture-tag-unknown" fallbackName="cold-paint fallback" />
      <TagChip tagId="orb-fixture-tag-1" variant="drawer" />
    </Row>
  );
}
