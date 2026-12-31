// A default from a flag: what each answer of PostHog means for a person.
import { describe, expect, it } from 'vitest';

import { DEFAULT_FLAGS, defaultsFrom, variantOf } from './setting-defaults';

const { flag } = DEFAULT_FLAGS.agent_notices;

describe('defaultsFrom', () => {
  it.each([
    ['off', { enabled: true, variant: 'off' }, false],
    ['on', { enabled: true, variant: 'on' }, true],
    ['control is the built-in value', { enabled: true, variant: 'control' }, true],
    ['not for this person: nothing given', { enabled: false, variant: null }, null],
  ])('%s', (_name, answer, value) => {
    expect(defaultsFrom({ [flag]: answer })).toEqual({ agent_notices: value });
  });

  it('changes nothing when the flag is missing or says something unknown', () => {
    expect(defaultsFrom({})).toEqual({});
    expect(defaultsFrom({ [flag]: { enabled: true, variant: 'loud' } })).toEqual({});
    expect(defaultsFrom({ [flag]: { enabled: true, variant: null } })).toEqual({});
  });
});

it('the built-in value is the control of an experiment', () => {
  expect(variantOf('agent_notices', true)).toBe('control');
  expect(variantOf('agent_notices', false)).toBe('off');
  expect(variantOf('priority_colors', true)).toBe('on');
});
