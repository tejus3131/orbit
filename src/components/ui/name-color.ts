/** The colour a name always gets, wherever it is drawn. */
export function nameColor(name: string): string {
  let sum = 0;
  for (const char of name) sum += char.codePointAt(0) ?? 0;
  return `color-mix(in oklch, var(--orb-tag-${(sum % 8) + 1}) 35%, var(--orb-surface))`;
}
