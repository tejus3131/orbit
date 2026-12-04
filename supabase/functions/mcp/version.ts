// The version this MCP deployment ships (card #218) — initialize's
// serverInfo.version. Mirrors package.json's version: the bundle cannot
// import the repo root (the same rule as brand.json), so this file is
// the copy scripts/release.mjs --apply writes in lockstep, and
// src/lib/version.test.tsx fails when the two ever drift.
export const APP_VERSION = '0.1.0';
