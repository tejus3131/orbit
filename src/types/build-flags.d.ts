// Build-time constants replaced by `define` in vite.config.ts.

/** True only in the Playwright build: compiles in the panel fault seam. */
declare const __E2E_FAULTS__: boolean;

/** The app's semver (e.g. '0.1.0') — package.json's version at build time. */
declare const __APP_VERSION__: string;

/** The deployed commit's full sha; 'dev' outside CI (vite.config.ts). */
declare const __COMMIT_SHA__: string;
