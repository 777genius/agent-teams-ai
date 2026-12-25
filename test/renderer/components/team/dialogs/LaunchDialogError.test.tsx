// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { LaunchDialogError } from '@renderer/components/team/dialogs/LaunchDialogError';
import { TEAM_LAUNCH_UNCONFIRMED_MESSAGE } from '@renderer/utils/memberLaunchFailureReasonText';

const openTeamTab = vi.hoisted(() => vi.fn());
vi.mock('@renderer/store', () => ({
  useStore: (select: (state: unknown) => unknown) => select({ openTeamTab }),
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));

function mount(error: string, onClose = vi.fn()) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() =>
    root.render(
      <LaunchDialogError error={error} teamName="TEST-team" cwd="/TEST" onClose={onClose} />
    )
  );
  return { host, onClose, unmount: () => act(() => root.unmount()) };
}

it('offers the team page only for a start that was not confirmed', () => {
  const unconfirmed = mount(TEAM_LAUNCH_UNCONFIRMED_MESSAGE);
  act(() => unconfirmed.host.querySelector('button')!.click());
  expect(openTeamTab).toHaveBeenCalledWith('TEST-team', '/TEST');
  expect(unconfirmed.onClose).toHaveBeenCalledOnce();
  unconfirmed.unmount();
  const resumeStarting = mount('launch.hostResume.stillStarting');
  expect(resumeStarting.host.querySelector('button')).not.toBeNull();
  resumeStarting.unmount();
  const failed = mount('Failed to launch team');
  expect(failed.host.querySelector('button')).toBeNull();
  failed.unmount();
});
