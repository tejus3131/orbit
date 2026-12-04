// Enforced by the commit-msg hook (package.json → simple-git-hooks →
// @commitlint/cli). The PR title gets the same grammar in CI
// (.github/workflows/pr-title.yml): a squash merge makes the title the
// commit subject. The grammar itself — types, card references, the
// trailing squash number — lives in scripts/commit-conventions.mjs
// (single owner, with tests); this file adapts it to commitlint.
import { validateHeader } from './scripts/commit-conventions.mjs';

export default {
  // No `extends`: a preset's style rules (subject case, body line length)
  // would reject messages the PR-title check accepts. One rule, one grammar.
  plugins: [
    {
      rules: {
        'orbit-card-ref': (parsed) => {
          const result = validateHeader(parsed.header ?? '');
          return [result.ok, result.errors.join('; ')];
        },
      },
    },
  ],
  rules: {
    'orbit-card-ref': [2, 'always'],
  },
};
