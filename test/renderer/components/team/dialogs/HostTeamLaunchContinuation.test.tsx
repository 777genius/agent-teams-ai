// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { HostTeamLaunchContinuation } from '@renderer/components/team/dialogs/HostTeamLaunchContinuation';
import { HOST_LAUNCH_NOTICES } from '@renderer/components/team/dialogs/useHostTeamResume';

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@renderer/components/ui/checkbox', () => ({
  Checkbox: ({ id }: { id?: string }) => <input type="checkbox" id={id} />,
}));

function mount(props: Partial<Parameters<typeof HostTeamLaunchContinuation>[0]>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() =>
    root.render(
      <HostTeamLaunchContinuation
        plan="blocked"
        notice={HOST_LAUNCH_NOTICES.stuck}
        continuable
        startFresh={false}
        onStartFreshChange={() => undefined}
        onRetryStop={() => undefined}
        retrying={false}
        {...props}
      />
    )
  );
  return { host, unmount: () => act(() => root.unmount()) };
}

it('offers the retry and the clean slate for a stuck stop, and the retry only once at a time', () => {
  const idle = mount({});
  expect(idle.host.textContent).toContain('launch.hostResume.retryStop');
  expect(idle.host.querySelector('input[type="checkbox"]')).not.toBeNull();
  expect(idle.host.querySelector('button')!.disabled).toBe(false);
  idle.unmount();
  const busy = mount({ retrying: true });
  expect(busy.host.querySelector('button')!.disabled).toBe(true);
  busy.unmount();
});
