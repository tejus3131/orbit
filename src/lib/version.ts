// The build's version identity (card #218): the semver from package.json
// and the deployed commit, both baked by vite.config.ts's `define`.
// Public by design — a version string and a commit id, the same label the
// GitHub Release of this deploy carries; 'dev' marks a local or PR build,
// the same fallback the telemetry release label uses.

/** The app's semver (e.g. '0.1.0') — package.json's version at build. */
export const APP_VERSION: string = __APP_VERSION__;

/** The deployed commit's short sha (e.g. 'a1b2c3d'); 'dev' off CI. */
export const COMMIT_SHA: string = __COMMIT_SHA__.slice(0, 7);
