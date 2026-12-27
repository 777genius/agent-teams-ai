import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { useLaunchHandover } from '@renderer/components/team/dialogs/useLaunchHandover';
import { useStore } from '@renderer/store';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TeamProvisioningProgress } from '@shared/types';

const TEAM = 'handover-team';

function handOverFor(run: Partial<TeamProvisioningProgress>): boolean {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const at = new Date().toISOString();
  useStore.setState({
    provisioningRuns: {
      'run-1': {
        runId: 'run-1',
        teamName: TEAM,
        state: 'assembling',
        message: '',
        startedAt: at,
        updatedAt: at,
        ...run,
      },
    },
    currentProvisioningRunIdByTeam: { [TEAM]: 'run-1' },
  });
  const handOver = vi.fn();
  const Probe = (): null => {
    useLaunchHandover({ open: true, enabled: true, teamName: TEAM, isSubmitting: false, handOver });
    return null;
  };
  const root = createRoot(document.createElement('div'));
  act(() => root.render(React.createElement(Probe)));
  act(() => root.unmount());
  return handOver.mock.calls.length > 0;
}

describe('useLaunchHandover', () => {
  afterEach(() => {
    useStore.setState({ provisioningRuns: {}, currentProvisioningRunIdByTeam: {} });
    vi.unstubAllGlobals();
  });

  it('hands a launch in flight over, but not the tail of a stopped one', () => {
    expect(handOverFor({})).toBe(true);
    expect(
      handOverFor({
        launchDiagnostics: [
          {
            id: 'stopped',
            memberName: 'alice',
            code: 'runtime_not_found',
            label: 'explicit-stop',
            severity: 'info',
            observedAt: new Date().toISOString(),
          },
        ],
      })
    ).toBe(false);
  });
});
