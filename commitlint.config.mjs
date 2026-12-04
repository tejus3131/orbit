// Enforced by the commit-msg hook (package.json → simple-git-hooks →
// @commitlint/cli). The PR title gets the same grammar in CI
// (.github/workflows/pr-title.yml): a squash merge makes the title the
// commit subject. The grammar itself — types, card references, the
// trailing squash number — lives in scripts/commit-conventions.mjs
// (single owner, with tests); this file adapts it to commitlint.
import { validateHeader } from './scripts/commit-conventions.mjs';

export default {
  extends: ['@commitlint/config-conventional'],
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
    // Dependabot bump titles ("chore(deps): bump actions/github-script
    // from d746ffe… to 3a2844b… (#145)") legitimately exceed 100 chars.
    'header-max-length': [0],
    'orbit-card-ref': [2, 'always'],
  },
};
