// Seed the perf account's mention notification (card #312) — the
// perf-nightly workflow runs this before the j10 journey, so the
// notification leg never depends on a manual maintainer step (the Dec
// 5 dispatch failed exactly there: the bell was empty).
//
// The sanctioned write path only: the row itself is inserted by the
// DATABASE (notify_chat_mentions, migration 0111) when a card comment
// carrying a [Perf](user:<id>) chip is written through mcp_add_comment
// — the same RPC and the same mention parser the app and the MCP ops
// use. This script never inserts a notification directly.
//
// Identity handling (no stored secrets):
//   * the perf account exists (E2E_PERF_EMAIL — the journey signs in
//     as it already);
//   * the ACTOR (who writes the comment; the fan-out excludes
//     self-mentions by design) is `seed-actor.<local-part>` of the
//     perf email, found or created via the GoTrue admin API, with its
//     password ROTATED every run — nobody ever signs in as it twice.
//
// Idempotent: if the perf account already holds any mention row, this
// exits 0 without touching anything (a deleted seed re-seeds on the
// next run; a read one is fine — the leg clicks "Show read").
//
// Env: SUPABASE_URL, SUPABASE_SECRET_KEY (apikey header — the repo's
// sanctioned secret-key posture), E2E_PERF_EMAIL. ADR-15-clean:
// schedule/dispatch-triggered workflow only, never a PR run.

const SUPABASE_URL = process.env.SUPABASE_URL;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const PERF_EMAIL = process.env.E2E_PERF_EMAIL;

if (!SUPABASE_URL || !SECRET_KEY || !PERF_EMAIL) {
  console.error(
    'seed-perf-mention: SUPABASE_URL, SUPABASE_SECRET_KEY and E2E_PERF_EMAIL are all required',
  );
  process.exit(1);
}

const local = PERF_EMAIL.split('@')[0] ?? '';
const ACTOR_EMAIL = `seed-actor.${local}@${PERF_EMAIL.split('@')[1] ?? ''}`;
const ACTOR_PASSWORD = `seed-${crypto.randomUUID()}-${crypto.randomUUID()}`;

/** One Supabase call; a non-2xx fails the seed loudly — a half-done
 *  seed must red the run, not silently skip. */
async function call(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      apikey: SECRET_KEY,
      'content-type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(
      `seed-perf-mention: ${options.method ?? 'GET'} ${path} → ${res.status}: ${await res.text()}`,
    );
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Find a user by email across the admin list (paginated, bounded —
 *  the preview instance holds a handful of accounts). */
async function findUser(email) {
  for (let page = 1; page <= 5; page += 1) {
    const res = await call(`/auth/v1/admin/users?page=${page}&per_page=200`);
    const hit = (res.users ?? []).find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit;
    if (!res.users || res.users.length < 200) return null;
  }
  return null;
}

// ── 1. The perf account and the actor ────────────────────────────────────

const perf = await findUser(PERF_EMAIL);
if (!perf) {
  throw new Error(`seed-perf-mention: perf account ${PERF_EMAIL} not found in GoTrue`);
}

let actor = await findUser(ACTOR_EMAIL);
if (!actor) {
  actor = await call('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email: ACTOR_EMAIL,
      password: ACTOR_PASSWORD,
      email_confirm: true,
      user_metadata: { name: 'Perf seed actor' },
    }),
  });
  console.log(`seed-perf-mention: created actor ${ACTOR_EMAIL}`);
} else {
  // Rotate: the password from the create (or a previous run's) is never
  // reused — every run signs in with a fresh one.
  await call(`/auth/v1/admin/users/${actor.id}`, {
    method: 'PUT',
    body: JSON.stringify({ password: ACTOR_PASSWORD }),
  });
}

// ── 2. Idempotency: any mention row already addressed to perf? ──────────

const existing = await call(
  `/rest/v1/notifications?user_id=eq.${perf.id}&kind=eq.mention&select=id&limit=1`,
);
if (existing.length > 0) {
  console.log('seed-perf-mention: a mention notification already exists — nothing to do');
  process.exit(0);
}

// ── 3. The target: perf's workspace → a board that has a card ───────────

const memberships = await call(
  `/rest/v1/workspace_members?user_id=eq.${perf.id}&select=workspace_id`,
);
if (memberships.length === 0) {
  throw new Error(`seed-perf-mention: ${PERF_EMAIL} is in no workspace`);
}

let target = null;
for (const { workspace_id } of memberships) {
  const boards = await call(
    `/rest/v1/boards?workspace_id=eq.${workspace_id}&select=id&order=updated_at.desc&limit=20`,
  );
  for (const board of boards) {
    const cards = await call(`/rest/v1/cards?board_id=eq.${board.id}&select=id&limit=1`);
    if (cards.length > 0) {
      target = { boardId: board.id, cardId: cards[0].id };
      break;
    }
  }
  if (target) break;
}
if (!target) {
  throw new Error('seed-perf-mention: no board with a card in any of the perf account workspaces');
}

// ── 4. The actor joins the workspace (the fan-out checks board access
// through the membership ladder, so the actor must be a member) ──────────

await call('/rest/v1/workspace_members', {
  method: 'POST',
  headers: { prefer: 'resolution=ignore-duplicates' },
  body: JSON.stringify({ workspace_id: memberships[0].workspace_id, user_id: actor.id }),
});

// ── 5. Sign in as the actor, write the mention comment — the DB does
// the rest (the comment insert fires the mention parser and the
// notification fan-out; the journey's leg then finds the row) ────────────

const session = await call('/auth/v1/token?grant_type=password', {
  method: 'POST',
  body: JSON.stringify({ email: ACTOR_EMAIL, password: ACTOR_PASSWORD }),
});

await call('/rest/v1/rpc/mcp_add_comment', {
  method: 'POST',
  headers: { authorization: `Bearer ${session.access_token}` },
  body: JSON.stringify({
    p_user_id: actor.id,
    p_arg: { card_id: target.cardId, body: `[Perf seed](user:${perf.id})` },
  }),
});

const seeded = await call(
  `/rest/v1/notifications?user_id=eq.${perf.id}&kind=eq.mention&select=id&limit=1`,
);
if (seeded.length === 0) {
  throw new Error(
    'seed-perf-mention: the comment landed but no mention notification was fanned out',
  );
}
console.log('seed-perf-mention: mention notification seeded for the perf account');
