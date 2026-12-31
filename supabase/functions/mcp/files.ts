// The part of the file tools that the database cannot do: take small files in,
// and sign the addresses for the others (ADR-0053). The database has already
// decided that this connection may.
import type { ServiceClient } from './helpers.ts';

const HOUR = 3600;

export function decoded(content: string): Uint8Array<ArrayBuffer> | null {
  try {
    const text = atob(content.replace(/^data:[^,]*,/, '').replace(/\s+/g, ''));
    return Uint8Array.from(text, (letter) => letter.charCodeAt(0));
  } catch {
    return null;
  }
}

/** What goes to the database: the size comes from the bytes when they are here,
 *  and the bytes stay here. A string is what is wrong. */
export function fileArguments(args: Record<string, unknown>): { args: Record<string, unknown>; bytes: Uint8Array<ArrayBuffer> | null } | string {
  const { content_base64: content, ...rest } = args;
  if (typeof content !== 'string') {
    return rest.size ? { args: rest, bytes: null } : 'give size, or the file itself as content_base64';
  }
  const bytes = decoded(content);
  return bytes?.length ? { args: { ...rest, size: bytes.length }, bytes } : 'content_base64 is not base64';
}

type Item = Record<string, unknown>;

/** Adds the addresses to the answer, or stores the bytes. Throws when storage refuses. */
export async function withStorage(
  service: ServiceClient,
  op: string,
  args: Item,
  data: Item,
  bytes: Uint8Array<ArrayBuffer> | null,
  finish: (fileId: string) => Promise<Item>,
): Promise<Item> {
  const files = service.storage.from('files');
  if (op === 'add_file') {
    const id = String(data.file_id);
    if (bytes) {
      const { error } = await files.upload(id, bytes, { contentType: String(args.mime).toLowerCase(), cacheControl: '31536000' });
      if (error) throw new Error('storage refused the file');
      return finish(id);
    }
    const { data: signed, error } = await files.createSignedUploadUrl(id);
    if (error || !signed) throw new Error('storage gave no address');
    return {
      ...data,
      upload: { method: 'PUT', url: signed.signedUrl, headers: { 'content-type': String(args.mime).toLowerCase() } },
      next: 'Send the bytes to upload.url, then call finish_file with this file_id.',
    };
  }
  if (op === 'get_files') {
    const items = data.items as Item[];
    if (items.length === 0) return data;
    const { data: signed } = await files.createSignedUrls(items.map((item) => String(item.file_id)), HOUR);
    const urls = new Map((signed ?? []).map((entry) => [entry.path, entry.signedUrl]));
    return { items: items.map((item) => ({ ...item, download_url: urls.get(String(item.file_id)) ?? null })) };
  }
  return data;
}
