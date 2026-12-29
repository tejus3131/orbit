// Slack-style user status: emoji + text + expiry, saved presets, DND,
// and work hours. The SERVER owns writes (RLS: own row only); the client
// keeps a cache for gating toasts the instant a status changes.
import { createSignal } from 'solid-js';
import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser } from './require-user';
import { AuthRequiredError } from './auth-required';
import { orbitFromPostgrest } from './errors/catalogue';
import { offlineRead } from './offline-query';

export type StatusPreset = {
  emoji: string | null;
  label: string | null;
  dnd: boolean;
  /** A `clear-after` choice. Missing on what was saved before 0169. */
  after?: string;
};

export type ScheduledStatus = StatusPreset & { startsAt: string; clearAt: string | null };

export type MyStatus = {
  emoji: string | null;
  label: string | null;
  /** ISO — when the current status clears itself (null = until removed). */
  clearAt: string | null;
  dnd: boolean;
  presets: StatusPreset[];
  /** The last few used, newest first (0169). */
  recents: StatusPreset[];
  /** The one that takes over at its time (0170). */
  scheduled: ScheduledStatus | null;
  workStart: string | null;
  workEnd: string | null;
  workdays: number[];
  /** What my own agent does reaches my inbox too (0151). */
  agentNotices: boolean;
};

export type PublicStatus = Pick<MyStatus, 'emoji' | 'label' | 'clearAt' | 'dnd'>;

const EMPTY: MyStatus = {
  emoji: null,
  label: null,
  clearAt: null,
  dnd: false,
  presets: [],
  recents: [],
  scheduled: null,
  workStart: null,
  workEnd: null,
  workdays: [1, 2, 3, 4, 5],
  agentNotices: true,
};

/** True when the saved status is still in effect (expiry respected). */
function isActive(status: { clearAt: string | null }): boolean {
  return status.clearAt === null || new Date(status.clearAt).getTime() > Date.now();
}

// ── the client cache (this device's own status, for toast gating) ─────────

const [myStatus, setMyStatus] = createSignal<MyStatus | null>(null);
export { myStatus };

/** Refresh the cache from the server (call on mount; cheap). */
export async function refreshMyStatus(): Promise<void> {
  try {
    setMyStatus(await getMyStatus());
  } catch {
    // statuses are decoration — never block anything on them
  }
}

/** Is DND silencing notifications right now? */
export function dndActive(): boolean {
  const status = myStatus();
  return Boolean(status?.dnd && isActive({ clearAt: status.clearAt }));
}

/** Work hours (local device time): true when the user is INSIDE them. */
export function insideWorkHours(): boolean {
  const status = myStatus();
  if (!status?.workStart || !status.workEnd) return true; // unset = always
  const now = new Date();
  const day = now.getDay() === 0 ? 7 : now.getDay(); // 1..7 (Mon..Sun)
  if (!status.workdays.includes(day)) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  const parse = (value: string): number => {
    const [h, m] = value.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  return minutes >= parse(status.workStart) && minutes < parse(status.workEnd);
}

// ── server functions ───────────────────────────────────────────────────────

export async function readMyStatus(): Promise<MyStatus> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return EMPTY;
  // The combined read (0145): the current status lives on the person
  // teams, presets and work hours in status_settings — get_my_status
  // returns both in the shape the old user_status row had.
  const { data, error } = await supabase.rpc('get_my_status');
  if (error || !data) return EMPTY;
  const row = data as {
    emoji: string | null;
    label: string | null;
    clear_at: string | null;
    dnd: boolean | null;
    presets: StatusPreset[] | null;
    recents: StatusPreset[] | null;
    scheduled: (StatusPreset & { starts_at: string; clear_at: string | null }) | null;
    work_start: string | null;
    work_end: string | null;
    workdays: number[] | null;
    agent_notices: boolean | null;
  };
  return {
    emoji: row.emoji ?? null,
    label: row.label ?? null,
    clearAt: row.clear_at ?? null,
    dnd: row.dnd ?? false,
    presets: row.presets ?? [],
    recents: row.recents ?? [],
    scheduled: row.scheduled && {
      emoji: row.scheduled.emoji,
      label: row.scheduled.label,
      dnd: row.scheduled.dnd,
      startsAt: row.scheduled.starts_at,
      clearAt: row.scheduled.clear_at,
    },
    workStart: row.work_start ?? null,
    workEnd: row.work_end ?? null,
    workdays: row.workdays ?? [1, 2, 3, 4, 5],
    agentNotices: row.agent_notices ?? true,
  };
}

/** My status, wrapped with the offline contract (#261): network first,
 *  the saved copy on a transport failure — the profile page's work
 *  hours paint from it offline. A server "no session" answers EMPTY
 *  and wins; only an unanswered request falls back. Not a router
 *  query — callers read it directly, so the plain `offlineRead` is the
 *  documented wrapper for reads the router does not own. */
export function getMyStatus(): Promise<MyStatus> {
  return offlineRead('my-status', () => readMyStatus(), EMPTY);
}

// The server functions write and re-read; the wrappers below put the answer
// in this browser's cache (a signal set on the server never gets there, #335).
async function writeStatus(input: {
  emoji?: string | null;
  label?: string | null;
  /** Minutes until it clears itself; null/undefined = no limit. */
  minutes?: number | null;
  /** The choice behind the minutes, to offer it again. */
  after?: string;
  /** Chosen times, ISO. A start in the future makes it wait. */
  startsAt?: string | null;
  clearAt?: string | null;
  /** Only drop the one that waits. */
  cancelScheduled?: boolean;
  dnd?: boolean;
}): Promise<MyStatus> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  // One write path (ADR-5): the same per-op function the MCP set_status
  // tool runs, under the caller's own JWT. The 'minutes' key is the
  // web's self-clearing window — the op settles clear_at on every write
  // (now + minutes when positive, no limit otherwise), and the tool
  // schema declares the same key (0121), so both surfaces arm it.
  const { error } = await supabase.rpc('mcp_set_status', {
    p_user_id: user.id,
    p_arg: {
      emoji: input.emoji ?? null,
      label: input.label ?? null,
      dnd: Boolean(input.dnd),
      minutes: input.minutes ?? null,
      after: input.after ?? '',
      starts_at: input.startsAt ?? null,
      clear_at: input.clearAt ?? null,
      cancel_scheduled: input.cancelScheduled ?? false,
    } as never,
  });
  if (error) {
    throw orbitFromPostgrest(error) ?? new Error(error.message);
  }
  return getMyStatus();
}

async function writeStatusPreset(preset: StatusPreset): Promise<MyStatus> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  // One write path (ADR-5): the read-modify-write the old TS writer did
  // (read presets, replace the matching one) is the op's —
  // atomic now, identical on both surfaces.
  const { error } = await supabase.rpc('mcp_save_status_preset', {
    p_user_id: user.id,
    p_arg: {
      emoji: preset.emoji ?? null,
      label: preset.label ?? null,
      dnd: Boolean(preset.dnd),
      after: preset.after ?? '',
    } as never,
  });
  if (error) {
    throw orbitFromPostgrest(error) ?? new Error(error.message);
  }
  return getMyStatus();
}

async function removeStatusPreset(index: number): Promise<MyStatus> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  // One write path (ADR-5): the op drops the preset at the index and
  // keeps the rest in order.
  const { error } = await supabase.rpc('mcp_delete_status_preset', {
    p_user_id: user.id,
    p_arg: { index } as never,
  });
  if (error) {
    throw orbitFromPostgrest(error) ?? new Error(error.message);
  }
  return getMyStatus();
}

async function writeWorkHours(input: {
  start?: string | null;
  end?: string | null;
  workdays?: number[];
}): Promise<MyStatus> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  // One write path (ADR-5): the op writes all three fields in one go
  // (absent workdays keeps the Mon–Fri default, like the app's writer).
  const { error } = await supabase.rpc('mcp_set_work_hours', {
    p_user_id: user.id,
    p_arg: {
      start: input.start ?? null,
      end: input.end ?? null,
      workdays: input.workdays ?? null,
    } as never,
  });
  if (error) {
    throw orbitFromPostgrest(error) ?? new Error(error.message);
  }
  return getMyStatus();
}

async function writeAgentNotices(on: boolean): Promise<MyStatus> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  const { error } = await supabase.rpc('set_agent_notices', { p_on: on });
  if (error) throw orbitFromPostgrest(error) ?? new Error(error.message);
  return getMyStatus();
}

const cached = async (next: Promise<MyStatus>) => {
  const status = await next;
  setMyStatus(status);
  return status;
};

/** Set (or clear) the status. `minutes` null = until removed. */
export const setStatus = (input: Parameters<typeof writeStatus>[0]) => cached(writeStatus(input));

/** Save the current status as a one-click preset. */
export const saveStatusPreset = (preset: StatusPreset) => cached(writeStatusPreset(preset));

export const deleteStatusPreset = (index: number) => cached(removeStatusPreset(index));

/** Work hours ('09:00'–'17:30', Monday=1..Sunday=7); null clears them. */
export const setWorkHours = (input: Parameters<typeof writeWorkHours>[0]) =>
  cached(writeWorkHours(input));

/** Whether my own agent's activity notifies me. */
export const setAgentNotices = (on: boolean) => cached(writeAgentNotices(on));

/** Another user's live status (hover cards, profile pages). */
export async function statusOf(userId: string): Promise<PublicStatus | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Status lives on the person teams (0145); every team of the account
  // wears the same one, the newest stamp wins.
  const { data } = await supabase
    .from('teams')
    .select('status_emoji, status_label, status_clear_at, status_dnd')
    .eq('kind', 'person')
    .eq('account_id', userId)
    .order('status_updated_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  const status: PublicStatus = {
    emoji: data.status_emoji ?? null,
    label: data.status_label ?? null,
    clearAt: data.status_clear_at ?? null,
    dnd: data.status_dnd ?? false,
  };
  return isActive({ clearAt: status.clearAt }) ? status : null;
}
