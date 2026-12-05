import { describe, expect, it } from 'vitest';
import { checkNamesFromWorkflow } from './check-ruleset-drift.mjs';

describe('checkNamesFromWorkflow — the name cross-assert', () => {
  const wf = [
    'name: e2e-full',
    'on:',
    '  pull_request:',
    'jobs:',
    '  shard:',
    '    runs-on: ubuntu-latest',
    '  gate:',
    '    name: e2e-full',
    '    needs: [shard]',
    '  drift:',
    '    runs-on: ubuntu-latest',
  ].join('\n');

  it('collects job ids and explicit names', () => {
    const names = checkNamesFromWorkflow(wf);
    expect([...names].sort()).toEqual(['drift', 'e2e-full', 'gate', 'shard']);
  });
  it('an explicit name overrides nothing — both the job id and the name report', () => {
    // `gate` (id) and `e2e-full` (name:) are both present; the ruleset
    // requires the NAME, and the cross-assert must find it.
    expect(checkNamesFromWorkflow(wf).has('e2e-full')).toBe(true);
  });
  it('a renamed gate disappears from the set — the tripwire catches it', () => {
    // rename the JOB's name: line (the 4-space one), not the workflow's
    const renamed = wf.replaceAll('    name: e2e-full', '    name: e2-full-suite');
    expect(checkNamesFromWorkflow(renamed).has('e2e-full')).toBe(false);
  });
});
