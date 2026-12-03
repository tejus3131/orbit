// Ids and names from supabase/seed.sql that the journeys address
// directly. The seed is the contract: change both together.

export const ROLES = {
  owner: { email: 'owner@example.test', name: 'Olivia Owner' },
  admin: { email: 'admin@example.test', name: 'Adam Admin' },
  member: { email: 'member@example.test', name: 'Mia Member' },
  viewer: { email: 'viewer@example.test', name: 'Vic Viewer' },
  outsider: { email: 'outsider@example.test', name: 'Otto Outsider' },
} as const;

export type Role = keyof typeof ROLES;

/** The storageState file the setup project writes for a role. */
export const authFile = (role: Role) => `e2e/.auth/${role}.json`;

/** Seeded user ids (auth.users, fourth group 8000) — mention chips carry
 *  them as data-user-id. */
export const USERS = {
  olivia: '5eed0000-0000-4000-8000-000000000001',
  adam: '5eed0000-0000-4000-8000-000000000002',
  mia: '5eed0000-0000-4000-8000-000000000003',
  vic: '5eed0000-0000-4000-8000-000000000004',
  otto: '5eed0000-0000-4000-8000-000000000005',
  bea: '5eed0000-0000-4000-8000-000000000006',
} as const;

export const WORKSPACE_ALPHA = '5eed0000-0000-4000-8001-00000000000a';
/** Workspace B (Seed Beta) — Bea's workspace; Mia is also a member.
 *  The r126 isolation journey watches it while workspace A writes. */
export const WORKSPACE_BETA = '5eed0000-0000-4000-8001-00000000000b';

/** Bea Beta, owner of Seed Beta. Not in ROLES — no journey needs her
 *  signed in at suite start (the setup project signs ROLES only); the
 *  r126 isolation journey signs her in by email when it needs her. */
export const BEA = { email: 'beta@example.test', name: 'Bea Beta' } as const;

/** Seed Alpha's Platform team — the role-flip fixture (r126). */
export const TEAMS = { platform: '5eed0000-0000-4000-8002-000000000001' } as const;

export const TEAMS = {
  /** Seed Alpha's Platform team (owner + two members). */
  platform: '5eed0000-0000-4000-8002-000000000001',
} as const;

export const BOARDS = {
  /** 200 cards; Mia edit, Vic view; tagged cards. */
  roadmap: '5eed0000-0000-4000-8003-000000000001',
  /** Explicit board_access only (Mia edit) — the access-request fixture. */
  private: '5eed0000-0000-4000-8003-000000000003',
  /** View-only for Mia and Vic. */
  announcements: '5eed0000-0000-4000-8003-000000000004',
} as const;

export const TAGS = {
  /** Seed Alpha's `perf` tag, on Roadmap cards 4, 8, 16, … */
  perf: { id: '5eed0000-0000-4000-8006-0000000000a3', name: 'perf' },
} as const;
