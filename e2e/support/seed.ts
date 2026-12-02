// Ids and names from supabase/seed.sql that the journeys address
// directly. The seed is the contract: change both together.

export const ROLES = {
  owner: { email: 'owner@example.test', name: 'Olivia Owner' },
  member: { email: 'member@example.test', name: 'Mia Member' },
  viewer: { email: 'viewer@example.test', name: 'Vic Viewer' },
  outsider: { email: 'outsider@example.test', name: 'Otto Outsider' },
} as const;

export type Role = keyof typeof ROLES;

/** The storageState file the setup project writes for a role. */
export const authFile = (role: Role) => `e2e/.auth/${role}.json`;

export const WORKSPACE_ALPHA = '5eed0000-0000-4000-8001-00000000000a';

export const BOARDS = {
  /** 200 cards; Mia edit, Vic view; tagged cards. */
  roadmap: '5eed0000-0000-4000-8003-000000000001',
  /** View-only for Mia and Vic. */
  announcements: '5eed0000-0000-4000-8003-000000000004',
} as const;

export const TAGS = {
  /** Seed Alpha's `perf` tag, on Roadmap cards 4, 8, 16, … */
  perf: { id: '5eed0000-0000-4000-8006-0000000000a3', name: 'perf' },
} as const;
