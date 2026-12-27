import { describe, expect, it } from 'vitest';

import { resolveTeamDisplayName } from './teamDisplayName';

describe('resolveTeamDisplayName', () => {
  it('prefers the display name over the technical host team id', () => {
    expect(resolveTeamDisplayName('host-team:497afeaa-0000', 'Alpha team')).toBe('Alpha team');
  });

  it('skips blank candidates and falls back to the id', () => {
    expect(resolveTeamDisplayName('host-team:497afeaa-0000', undefined, '  ', null)).toBe(
      'host-team:497afeaa-0000'
    );
  });
});
