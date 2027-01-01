// A file in a message is written `[name](file:<id>)`, the way a mention is
// (ADR-0053). Here is how it gets in and out of the text, and what may be added.

import type { FileKind } from './telemetry';

export type FileRef = { id: string; name: string };

const REF =
  /\[([^\]\n]{1,160})\]\(file:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

export function splitFiles(body: string): { text: string; files: FileRef[] } {
  if (!body.includes('](file:')) return { text: body, files: [] };
  const files: FileRef[] = [];
  const text = body.replace(REF, (_, name: string, id: string) => {
    if (!files.some((file) => file.id === id)) files.push({ id, name });
    return '';
  });
  return { text: text.replace(/\n{3,}/g, '\n\n').trim(), files };
}

export const joinFiles = (text: string, files: readonly FileRef[]): string =>
  [text.trim(), files.map((file) => `[${file.name}](file:${file.id})`).join('\n')]
    .filter(Boolean)
    .join('\n\n');

export const MOST_FILES = 5;
const MB = 1024 * 1024;

/** The same list as the bucket's (0178). */
export const FILE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
] as const;

/** Why this file cannot be added, or null. */
export function refusal(file: { type: string; size: number; name: string }): string | null {
  if (!(FILE_TYPES as readonly string[]).includes(file.type))
    return `${file.name}: only images, PDFs, videos and audio can be added.`;
  const most = /^(video|audio)\//.test(file.type) ? 25 : 10;
  return file.size > most * MB ? `${file.name} is larger than ${most} MB.` : null;
}

/** For the counts: what kind of file, never which. */
export const fileKind = (mime: string): FileKind => {
  if (mime === 'application/pdf') return 'pdf';
  const kind = mime.split('/')[0];
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'other';
};

export const fileSize = (bytes: number): string =>
  bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Where it is saved from, under its own name. */
export function downloadHref(url: string, name: string): string {
  // One added on this device is saved by the link's `download` instead.
  if (!/^https?:/.test(url)) return url;
  const saved = new URL(url);
  saved.searchParams.set('download', name);
  return saved.href;
}
