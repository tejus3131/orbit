// The typed flag registry (ADR-17): the single source of truth for every
// feature flag Orbit consumes. Application code reads decisions through
// `flag()` (./snapshot.ts) — components never import a PostHog SDK or name
// a PostHog key directly.
//
// Every registered flag records the metadata the flag contract requires
// (docs/standards/feature-flags-and-ui-playground.md): purpose, safe fallback, scope,
// owner, and expiry, plus the exact behavior the fallback restores. The
// registry is code — a key is renamed by migration, and a flag is removed
// here AND in PostHog when its lifecycle ends (governance and lifecycle
// rules: docs/runbooks/posthog.md).
export type FlagPurpose = 'release' | 'operational' | 'permission' | 'experiment';

/** Who the flag must be consistent for. Workspace-scoped flags evaluate
 *  with the verified active workspace as a person-property override, and
 *  their PostHog rules must use exact workspace IDs at 100% rollout — a
 *  user-percentage rule would split teammates (the contract's limit). */
export type FlagScope = 'user' | 'workspace';

/** The slice the runtime reads: evaluation (evaluate.ts) resolves on
 *  scope/kind, and flagValue's pending read serves the fallback. */
export type FlagMeta = {
  readonly scope: FlagScope;
};

/** The contract's documentation slice — purpose, who owns the flag, when
 *  it goes, and the exact behavior the fallback restores. No runtime code
 *  reads these (only FLAG_OWNERSHIP below and the tests do). */
export type FlagOwnership = {
  readonly purpose: FlagPurpose;
  /** The responsible maintainer (the review/expiry owner). */
  readonly owner: string;
  /** Removal/review date for temporary flags, or the explicit reason a
   *  permission/ops flag is permanent (data-playbook lifecycle table). */
  readonly expiry: string;
  /** The exact behavior the fallback restores. */
  readonly rollback: string;
};

export type BooleanFlagDef = FlagMeta & {
  readonly kind: 'boolean';
  /** The value when evaluation is missing, times out, is quota-limited,
   *  or returns an unknown value. There is no universal safe value. */
  readonly fallback: boolean;
};

export type VariantFlagDef = FlagMeta & {
  readonly kind: 'variant';
  /** The finite, stable variant union. Renaming a variant is a migration. */
  readonly variants: readonly string[];
  /** The declared control — the value for "off", unknown, and missing. */
  readonly fallback: string;
};

export type FlagDef = BooleanFlagDef | VariantFlagDef;

// The registry was EMPTY until the rt v2 transport (card #288): the
// first two entries are ADR-0030 D8's gate flags — the v2 transport
// module (`src/lib/rt/connection.ts`) creates no channel at all while
// they are off, so flag-off is byte-identical to today. The contract
// card #296 deletes them WITH the old path — there is no third path.
//
// The registry rides the shared entry chunk and /b/:boardId sits at its
// bundle budget: the shipped def carries ONLY the fields evaluation
// reads, the two structurally identical gates share one frozen def, and
// the entry-closure consumers read FLAG_COUNT (a primitive the bundler
// inlines) instead of FLAGS — importing the def map here would
// materialize every def object in the entry chunk for a key count. The
// contract's documentation fields live in FLAG_OWNERSHIP below —
// type-checked per key, verbatim, but compiled out of every bundle
// (nothing runtime-side imports it).
const rtGate = {
  kind: 'boolean',
  scope: 'user',
  fallback: false,
} as const satisfies Omit<BooleanFlagDef, 'purpose'>;

export const FLAGS = {
  rt_v2_board: rtGate,
  rt_v2_workspace: rtGate,
} as const satisfies Record<string, FlagDef>;

/** The number of registered flags, for entry-closure consumers (FlagSync's
 *  empty-registry guard) that must not pull the def map into the entry
 *  chunk. A literal so the bundler inlines it; flags.test.tsx pins it to
 *  Object.keys(FLAGS).length, so a registration that forgets it fails CI. */
export const FLAG_COUNT = 2;

/** The contract's ownership record, per flag key — the purpose/owner/
 *  expiry/rollback table the feature-flags standard requires every
 *  registered flag to carry. Compile-time only: keeping these strings
 *  out of the runtime object is what keeps the entry chunk (and every
 *  route's first-load budget) from paying for documentation. */
export const FLAG_OWNERSHIP = {
  rt_v2_board: {
    purpose: 'operational',
    owner: 'Tejus Gupta <hello@tejusgupta.dev>',
    expiry: 'removed with the rt v2 contract card #296 (ADR-0030 D8)',
    rollback:
      'the v1 server producers (boardStream et al.) keep serving realtime; the v2 transport creates no board-topic channel',
  },
  rt_v2_workspace: {
    purpose: 'operational',
    owner: 'Tejus Gupta <hello@tejusgupta.dev>',
    expiry: 'removed with the rt v2 contract card #296 (ADR-0030 D8)',
    rollback:
      'the v1 server producers (workspaceStream et al.) keep serving realtime; the v2 transport creates no workspace-topic channel',
  },
} as const satisfies Record<keyof typeof FLAGS, FlagOwnership>;

export type FlagKey = keyof typeof FLAGS;

/** The typed value of a flag: its variant union, or a boolean. */
export type FlagValue<K extends FlagKey> = (typeof FLAGS)[K] extends VariantFlagDef
  ? (typeof FLAGS)[K]['variants'][number]
  : boolean;
