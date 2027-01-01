// What can be done with a file: save it under its own name, or pass its link on.
import { downloadHref } from '../../lib/file-refs';
import { filePath } from '../../lib/nav/addresses';
import { copyText } from '../ui/pointer-menu';

/** Works for as long as the file is there, for whoever may read it. */
export const copyFileLink = (id: string) =>
  copyText(
    `${window.location.origin}${filePath(id)}`,
    'Link copied. It opens for people who can see this file.',
  );

export function saveFile(url: string, name: string): void {
  const link = document.createElement('a');
  link.href = downloadHref(url, name);
  link.download = name;
  link.click();
}
