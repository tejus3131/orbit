import { defineConfig } from 'oxlint';
import solidV2 from 'eslint-plugin-solid/configs/v2';

export default defineConfig({
  jsPlugins: ['eslint-plugin-solid'],
  ignorePatterns: ['**/*.gen.*', 'dist'],
  settings: solidV2.settings,
  rules: {
    ...solidV2.rules,
    // Card #140: console.* is the loggers' job — every other surface
    // goes through logDebug/logWarn/logError (src/lib/logger.ts),
    // serverLog (src/server/logger.ts) or mcpLog
    // (supabase/functions/mcp/logger.ts, card #122). The override below
    // is the whole exemption list; a new console call fails lint.
    'no-console': 'error',
  },
  overrides: [
    {
      // Node CLI scripts print by design; `no-console` is an app-code rule.
      files: ['scripts/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // The e2e journeys print their measurement lines for the CI run
      // log (the workflow's summary reads them — j10's perf journey);
      // same class as scripts/**.
      files: ['e2e/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // The loggers own the console — the emit primitives everything
      // else must call instead (see the rule above).
      files: ['src/lib/logger.ts', 'src/server/logger.ts', 'supabase/functions/mcp/logger.ts'],
      rules: { 'no-console': 'off' },
    },
    {
      // L5 (docs/architecture/layers/l5-views.md): a component reads the
      // store through selectors and emits ops; it never imports the server
      // layer. Server fns in mixed `src/lib` modules are the sync engine's
      // (L3) path, not a component's.
      files: ['src/components/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/server/**', '**/server-config'],
                message:
                  'Components may not import the server layer (L5 → L0/L1). Read the store through selectors (L2) and emit ops instead.',
              },
            ],
          },
        ],
      },
    },
    {
      // L2/L4 (docs/architecture/layers/): lib is imported BY views, never
      // the reverse — a lib module importing a component reintroduces the
      // staleness bug the layering exists to prevent.
      files: ['src/lib/**'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/components/**'],
                message:
                  'src/lib may not import components (L2/L4 never reach up into L5). Pass data in; let the view render it.',
              },
            ],
          },
        ],
      },
    },
  ],
});
