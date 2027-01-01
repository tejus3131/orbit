// Files in chats, comments and on cards (ADR-0053): adding one, and what is
// known about the ones on screen. The bytes go straight to storage, which asks
// the database who may.
import { createSignal } from 'solid-js';

import { createSupabaseRequestClient } from '../server/supabase';
import { cacheGet, cachePut } from './cache';
import { orbitFromPostgrest } from './errors/catalogue';
import { refusal } from './file-refs';
import { requireUser } from './require-user';
import { browserClient } from './supabase-client';

export type FilePlace =
  { boardId: string } | { cardId: string; onCard?: boolean } | { channelId: string };
export type FileInfo = {
  id: string;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  uploader: string;
  /** Good for an hour. */
  url: string | null;
};

const URL_SECONDS = 3600;
const COLUMNS = 'id, name, mime, size, width, height, uploader';
type Client = ReturnType<typeof createSupabaseRequestClient>;

/** Their addresses, asked for under the reader's own rights. */
async function withUrls(db: Client, rows: Omit<FileInfo, 'url'>[]): Promise<FileInfo[]> {
  if (rows.length === 0) return [];
  const { data } = await db.storage.from('files').createSignedUrls(
    rows.map((row) => row.id),
    URL_SECONDS,
  );
  const urls = new Map((data ?? []).map((entry) => [entry.path, entry.signedUrl]));
  return rows.map((row) => ({ ...row, url: urls.get(row.id) || null }));
}

async function readFiles(ids: string[]): Promise<FileInfo[]> {
  'use server';
  const db = createSupabaseRequestClient();
  if (!(await requireUser(db))) return [];
  const { data, error } = await db.from('files').select(COLUMNS).in('id', ids.slice(0, 200));
  if (error) throw new Error('Could not read the files');
  return withUrls(db, data);
}

async function readCardFiles(cardId: string): Promise<FileInfo[]> {
  'use server';
  const db = createSupabaseRequestClient();
  if (!(await requireUser(db))) return [];
  const { data, error } = await db
    .from('files')
    .select(`${COLUMNS}, channels!inner(card_id)`)
    .eq('on_card', true)
    .eq('ready', true)
    .eq('channels.card_id', cardId)
    .order('created_at');
  if (error) throw new Error('Could not read the files');
  return withUrls(
    db,
    data.map(({ channels: _, ...row }) => row),
  );
}

async function startFile(place: FilePlace, file: Record<string, string | number>) {
  'use server';
  const db = createSupabaseRequestClient();
  await requireUser(db);
  const { data, error } = await db.rpc('start_file', {
    p_arg: {
      ...file,
      ...('cardId' in place
        ? { card_id: place.cardId, on_card: Boolean(place.onCard) }
        : 'channelId' in place
          ? { channel_id: place.channelId }
          : { board_id: place.boardId }),
    },
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not add the file');
  return data;
}

async function finishFile(id: string): Promise<string> {
  'use server';
  const db = createSupabaseRequestClient();
  await requireUser(db);
  const { data, error } = await db.rpc('finish_file', { p_id: id });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not add the file');
  return (data as { name: string }).name;
}

async function dropFile(id: string): Promise<void> {
  'use server';
  const db = createSupabaseRequestClient();
  await requireUser(db);
  const { error } = await db.rpc('remove_file', { p_id: id });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not remove the file');
}

// ── what is known ──────────────────────────────────────────────────────────
type Known = { info: FileInfo; at: number };
const known = new Map<string, Known>();
const [changed, setChanged] = createSignal(0, { ownedWrite: true });
const keep = (infos: FileInfo[]) => {
  for (const info of infos) {
    // One added here shows from this device, without a second download.
    const mine = known.get(info.id)?.info.url;
    const url = mine?.startsWith('blob:') ? mine : info.url;
    known.set(info.id, { info: { ...info, url }, at: Date.now() });
  }
  setChanged((n) => n + 1);
};

export const knownFile = (id: string): FileInfo | undefined => {
  changed();
  return known.get(id)?.info;
};

let wanted = new Set<string>();
/** Ask for these unless they are known. Everything asked for at once is one read. */
export function wantFiles(ids: readonly string[]): void {
  for (const id of ids) {
    const last = known.get(id);
    const good =
      last &&
      (last.info.url?.startsWith('blob:') || Date.now() - last.at < (URL_SECONDS - 300) * 1000);
    if (!good) wanted.add(id);
  }
  if (wanted.size === 0) return;
  queueMicrotask(() => {
    const now = [...wanted];
    wanted = new Set();
    if (now.length > 0) void readFiles(now).then(keep, () => {});
  });
}

/** One by its address; null when it is gone or not for you. */
export const fileById = async (id: string): Promise<FileInfo | null> =>
  (await readFiles([id]))[0] ?? null;

const cardKey = (cardId: string) => `files:${cardId}`;
export async function cardFiles(cardId: string): Promise<FileInfo[]> {
  try {
    const list = await readCardFiles(cardId);
    keep(list);
    // Offline their names still show; an address would be too old by then.
    cachePut(
      cardKey(cardId),
      list.map((file) => ({ ...file, url: null })),
    );
    return list;
  } catch (error) {
    const saved = await cacheGet<FileInfo[]>(cardKey(cardId));
    if (saved) return saved;
    throw error;
  }
}

export const removeFile = (id: string): Promise<void> => dropFile(id);

// ── adding ─────────────────────────────────────────────────────────────────
const MAX_SIDE = 2000;

/** A photo as large as a screen needs, and without the place it was taken.
 *  A GIF would stop moving, so it stays as it is. */
async function shrink(file: File): Promise<{ blob: Blob; width?: number; height?: number }> {
  if (!file.type.startsWith('image/')) return { blob: file };
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error(`${file.name}: this picture cannot be read.`);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
    if (file.type === 'image/gif')
      return { blob: file, width: picture.width, height: picture.height };
    const width = Math.max(1, Math.round(picture.width * scale));
    const height = Math.max(1, Math.round(picture.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(picture, 0, 0, width, height);
    const as = (type: string) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
    let blob = await as('image/webp');
    // Safari answers with a PNG, which is far too large for a photo.
    if (blob?.type !== 'image/webp' && file.type === 'image/jpeg') blob = await as('image/jpeg');
    if (!blob) throw new Error(`${file.name}: this picture cannot be read.`);
    return { blob, width, height };
  } finally {
    picture.close();
  }
}

/** All the way: checked, made small, sent. Rejects with words for people. */
export async function addFile(file: File, place: FilePlace): Promise<FileInfo> {
  // Large photos are fine: they are made small first.
  const no = refusal({
    type: file.type,
    name: file.name,
    size: file.type.startsWith('image/') && file.type !== 'image/gif' ? 1 : file.size,
  });
  if (no) throw new Error(no);
  const client = browserClient();
  if (!client) throw new Error('Files cannot be added in this build');
  const { blob, width, height } = await shrink(file);
  const id = await startFile(place, {
    name: file.name || 'file',
    mime: blob.type,
    size: blob.size,
    ...(width && height ? { width, height } : {}),
  });
  const { error } = await client.storage.from('files').upload(id, blob, {
    contentType: blob.type,
    cacheControl: '31536000',
  });
  if (error) {
    void dropFile(id).catch(() => {});
    throw new Error(`${file.name} could not be sent. Try again.`);
  }
  const info: FileInfo = {
    id,
    name: await finishFile(id),
    mime: blob.type,
    size: blob.size,
    width: width ?? null,
    height: height ?? null,
    uploader: '',
    url: URL.createObjectURL(blob),
  };
  keep([info]);
  return info;
}
