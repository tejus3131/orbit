// The brand config — the single source of truth for every brand fact
// (docs/product/plans/pwa-seo-brand-plan.md, phase 5). Everything user-facing derives
// from here: page titles, headings, invite emails, the MCP server text,
// the SW notification title, the manifest (emitted at build time by the
// plugin in vite.config.ts). The name is NOT decided yet — this module
// exists so the rename, when it happens, is a one-file change plus the
// edge function's JSON (see supabase/functions/mcp/brand.json).
//
// Renamed with the brand (pre-launch, sole user): wire-protocol strings
// (`orb_` token prefix, `orbit-card-ref:`, `ob_*` cookies), storage keys,
// the PostHog property (`orbit_workspace_id`), DB identifiers, and the
// `--orb-*` CSS token prefix (was `--fd-*`; ADR-16 amended in the same
// PR that renamed it).
//
// Server code imports this module directly (it is dependency-free and
// isomorphic); the edge function cannot import `src/`, so its strings
// live in `supabase/functions/mcp/brand.json` and a parity test pins
// the two files to the same values.

/** The brand facts. `name` reads the VITE_APP_NAME override so a
 *  deployment can carry a different display name without a fork. */
export const brand = {
  /** The product name (manifest `name`, titles, headings). */
  name: import.meta.env?.VITE_APP_NAME ?? 'Orbit',
  /** The short name (manifest `short_name`; ≤ 12 chars). */
  shortName: import.meta.env?.VITE_APP_NAME ?? 'Orbit',
  /** The landing <h1> area / OG description. */
  tagline: 'A shared workspace for people and AI agents',
  /** The manifest + meta description seed. */
  description: 'Boards, chat, and AI agents in one shared team workspace.',
  /** The legal identity (privacy policy's data controller). */
  legalName: 'Orbit',
  /** The policy + support contact — env-driven (VITE_CONTACT_EMAIL,
   *  set per deployment), falling back to the prod support address. */
  contactEmail: import.meta.env?.VITE_CONTACT_EMAIL ?? 'support@orbit.tejusgupta.dev',
  /** The canonical/OG base URL — the deployment's own origin when
   *  advertised (VITE_APP_URL), the prod URL otherwise. */
  url: import.meta.env?.VITE_APP_URL ?? 'https://orbit.tejusgupta.dev',
  /** The title bar of the installed app: the page's own background, so the bar
   *  is part of the page. no-flash-script.ts has both written out. */
  themeColor: '#0a0a09',
  themeColorLight: '#fefefd',
  /** Added to icon and card addresses. Installed apps and link previews
   *  keep an image for as long as its address stays the same, so raise
   *  this when the artwork changes. */
  artVersion: '2',
  /** The OG/Twitter card image (1200×630), site-absolute. */
  ogImage: '/og.png',
  /** Organization JSON-LD `sameAs` — the public GitHub repo. */
  social: ['https://github.com/tejus3131/orbit'] as string[],
} as const;

/** The address of a brand image, with the artwork's version. */
export const art = (path: string): string => `${path}?v=${brand.artVersion}`;

/** The app's display name — the one accessor most call sites want. */
export const appName = brand.name;

/** What an agent app calls the connection. One word: a space would split
 *  the command people copy. */
export const serverNameOf = (name: string): string => name.toLowerCase().replace(/\s+/g, '-');
export const serverName = serverNameOf(brand.name);
