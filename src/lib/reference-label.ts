// The name inside a `[name](team:<id>)` link. Names are free text, and some
// characters end or break the link, so those travel as HTML entities: Markdown
// shows them as written, and nothing that looks for `](` sees a bracket.
// `md_label` in SQL (0176) writes the same form.

export const encodeLabel = (name: string): string =>
  name
    .replace(/&(?=#?\w+;)/g, '&#38;')
    .replace(/[[\]\\`<|]/g, (character) => `&#${character.charCodeAt(0)};`)
    .replace(/\s*\n\s*/g, ' ');

export const decodeLabel = (label: string): string =>
  label
    .replace(/\\([[\]\\])/g, '$1')
    .replace(/&#(38|60|91|92|93|96|124);/g, (_, code: string) => String.fromCharCode(Number(code)));

/** Matches a label, also one written before names were encoded or by an agent:
 *  `[Q1] Plan` and `\[Q1\] Plan`. The branches never overlap, so that a long
 *  run of brackets or backslashes cannot make it slow. */
export const LABEL = String.raw`(?:\\(?!\]\()[^\n]|\\(?=\]\()|\[[^[\]\\\n]*\]|\[|[^[\]\\\n])`;
