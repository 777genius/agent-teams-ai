import { describe, expect, it } from 'vitest';

import { isOpenCodeRuntimeActionBusy } from './runtimeInstallActionUi';

import type { OpenCodeRuntimeStatus } from '@shared/types';

const ready = {
  installed: true,
  source: 'app-managed',
  state: 'ready',
  version: '2.6.7',
  sourceRevision: 'a'.repeat(64),
  v2Support: 'ready',
} as OpenCodeRuntimeStatus;

describe('isOpenCodeRuntimeActionBusy', () => {
  it('keeps a confirmed ready runtime actionable during a background refresh', () => {
    expect(isOpenCodeRuntimeActionBusy(ready, true, false)).toBe(false);
  });

  it('blocks on first load, unconfirmed status, install in flight and installing states', () => {
    expect(isOpenCodeRuntimeActionBusy(null, true, false)).toBe(true);
    expect(isOpenCodeRuntimeActionBusy({ ...ready, sourceRevision: undefined }, true, false)).toBe(
      true
    );
    expect(isOpenCodeRuntimeActionBusy({ ...ready, state: 'failed' }, true, false)).toBe(true);
    expect(isOpenCodeRuntimeActionBusy(ready, false, true)).toBe(true);
    expect(isOpenCodeRuntimeActionBusy({ ...ready, state: 'installing' }, false, false)).toBe(true);
  });
});
