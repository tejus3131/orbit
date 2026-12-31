/** A server function's own name from the address it is called at, as a build
 *  writes it: `/_server/data/getBoards-1a2b3c` is `getBoards`. */
export function functionName(address: string): string {
  const last = decodeURIComponent(address.split('?')[0]!.split('/').at(-1) ?? '');
  return last
    .split('#')
    .at(-1)!
    .replace(/-[0-9a-f]+$/, '');
}
