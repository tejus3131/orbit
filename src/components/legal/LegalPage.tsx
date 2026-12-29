// The legal pages' shared shell: the reading layout, the "last changed" line, a
// contents list and the contact line every policy page carries. Content lives
// in the route files; this only owns the frame.
import type { JSX } from '@solidjs/web';

import { CONTACT } from '../../lib/nav/addresses';
import { SeoHead } from '../../lib/seo';
import { PublicFooter } from '../PublicFooter';
import { ContentPage, InShort } from '../public/ContentPage';

export function LegalPage(props: {
  title: string;
  description: string;
  path: string;
  updated: string;
  lead: string;
  /** What the text below says, in a few lines. It adds nothing of its own. */
  inShort: readonly string[];
  /** The section titles, in order: section `n` is the nth of these. */
  contents: readonly string[];
  children: JSX.Element;
}) {
  return (
    <>
      <SeoHead
        title={props.title}
        description={props.description}
        path={props.path}
        image={`/og${props.path}.png`}
      />
      <ContentPage
        title={props.title.split(' — ')[0]!}
        lead={props.lead}
        meta={`Last changed ${props.updated}`}
        contents={props.contents.map((title, i) => ({ id: `s${i + 1}`, title }))}
      >
        <InShort
          points={props.inShort}
          note="This is a summary. The full text below is what counts."
        />
        {props.children}
        <p class="mt-14! border-t border-orb-line pt-orb-5">
          Questions about this page? <a href={CONTACT}>Contact us</a>.
        </p>
      </ContentPage>
      <PublicFooter />
    </>
  );
}

/** A numbered section of a legal page; `#s<n>` links to it. */
export function LegalSection(props: { n: string; title: string; children: JSX.Element }) {
  return (
    <section id={`s${props.n}`}>
      <h2>
        {props.n}. {props.title}
      </h2>
      {props.children}
    </section>
  );
}
