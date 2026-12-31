import { showToast } from './toasts';

export async function copyLink(url: string, done = 'Link copied') {
  try {
    await navigator.clipboard.writeText(url);
    showToast({ message: done });
  } catch {
    showToast({ message: 'Could not copy — select the link text instead.', tone: 'danger' });
  }
}
