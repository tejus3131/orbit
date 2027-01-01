// Every blog picture comes twice: `<name>.webp` for the dark theme and
// `<name>-light.webp` for the light one (scripts/generate-blog-art.mjs).
export const coverOf = (slug: string) => `/blog/${slug}.webp`;

export const lightOf = (src: string) => src.replace(/\.webp$/, '-light.webp');
