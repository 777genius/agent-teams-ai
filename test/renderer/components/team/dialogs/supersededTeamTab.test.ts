import { describe, expect, it } from 'vitest';

import { findSupersededTeamTab } from '../../../../../src/renderer/components/team/dialogs/supersededTeamTab';

import type { Tab } from '../../../../../src/renderer/types/tabs';

const team = (id: string, teamName: string) =>
  ({ id, type: 'team', label: teamName, teamName }) as Tab;

describe('findSupersededTeamTab', () => {
  it('closes the old-name tab once the Host identity tab is open', () => {
    const tabs = [team('a', 'legacy'), team('b', 'host-team:1')];
    expect(findSupersededTeamTab(tabs, 'legacy', 'host-team:1')).toBe('a');
  });

  it('keeps the old tab when the launch did not open the new one', () => {
    expect(findSupersededTeamTab([team('a', 'legacy')], 'legacy', 'host-team:1')).toBeUndefined();
  });

  it('does nothing for the same identity', () => {
    expect(findSupersededTeamTab([team('a', 'legacy')], 'legacy', 'legacy')).toBeUndefined();
  });
});
