import { describe, expect, it } from 'vitest';

import { older, version } from '../../scripts/ci/release/contract.js';

describe('release contract version tags', () => {
  it('accepts stable and prerelease semantic tags', () => {
    expect(version('v2.20.0')).toBe('2.20.0');
    expect(version('v2.20.0-beta.1')).toBe('2.20.0-beta.1');
    expect(() => version('v2.20')).toThrow('Semantic tag required');
  });

  it('orders prerelease tags by semantic version precedence', () => {
    expect(older('v2.20.0-beta.1', 'v2.20.0')).toBe(true);
    expect(older('v2.20.0', 'v2.20.0-beta.1')).toBe(false);
    expect(older('v2.20.0-beta.1', 'v2.20.0-beta.2')).toBe(true);
    expect(older('v2.20.0-beta.2', 'v2.20.0-beta.1')).toBe(false);
    expect(older('v2.20.0-beta.1', 'v2.17.2')).toBe(false);
  });
});
