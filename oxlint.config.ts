import { defineConfig } from 'oxlint';
import solidV2 from 'eslint-plugin-solid/configs/v2';

export default defineConfig({
  jsPlugins: ['eslint-plugin-solid'],
  ignorePatterns: ['**/*.gen.*', 'dist'],
  settings: solidV2.settings,
  rules: {
    ...solidV2.rules,
    // Warn, not error: existing lib/server code logs to console (#160); the
    // ratchet to error happens when those call sites are cleaned up.
    'no-console': 'warn',
  },
  overrides: [
    {
      // Node CLI scripts print by design; `no-console` is an app-code rule.
      files: ['scripts/**'],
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
