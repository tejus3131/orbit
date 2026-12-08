// Extracted from the playground component registry (card #137): the
// Surface gallery page. The registry stays a wiring file (L5 rule 6);
// the JSX is the registry's, verbatim.
import { Surface } from '../ui/Surface';
import { Row, ThemePair } from './GalleryParts';

export function SurfaceGallery() {
  return (
    <>
      <Row label="Tones — raised (level 1), well, page">
        <Surface>A raised card — shadow-orb-1</Surface>
        <Surface tone="well">A well — bg-orb-bg-1</Surface>
        <Surface tone="page">A page — bg-orb-bg</Surface>
      </Row>
      <Row label="Light and dark">
        <ThemePair>
          {() => (
            <Surface>
              <div class="p-4 text-orb-md">A card</div>
            </Surface>
          )}
        </ThemePair>
      </Row>
    </>
  );
}
