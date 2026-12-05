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
        <Surface tone="well">A well — bg-orb-bg-2</Surface>
        <Surface tone="page">A page — bg-orb-bg</Surface>
      </Row>
      <Row label="Flat vs elevated — the P2 experiment, side by side">
        <ThemePair>
          {() => (
            <div class="flex gap-3">
              <Surface flat>
                <div class="p-4 text-orb-sm">Flat</div>
              </Surface>
              <Surface>
                <div class="p-4 text-orb-sm">Elevated</div>
              </Surface>
            </div>
          )}
        </ThemePair>
      </Row>
    </>
  );
}
