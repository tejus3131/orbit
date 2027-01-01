// A post's cover in the reader's theme. The theme is a class on <html>, which
// <picture> cannot ask about, so both are in the page and app.css hides one.
// Both are lazy, the first on the page too: a hidden lazy picture is never
// downloaded, a hidden eager one is.
import { coverOf, lightOf } from '../../lib/blog-pictures';

export function Cover(props: { slug: string; alt: string; class: string; first?: boolean }) {
  const picture = (theme: 'dark' | 'light', src: string) => (
    <img
      data-on={theme}
      src={src}
      alt={props.alt}
      width="1600"
      height="840"
      loading="lazy"
      fetchpriority={props.first ? 'high' : undefined}
      class={props.class}
    />
  );
  return (
    <>
      {picture('dark', coverOf(props.slug))}
      {picture('light', lightOf(coverOf(props.slug)))}
    </>
  );
}
