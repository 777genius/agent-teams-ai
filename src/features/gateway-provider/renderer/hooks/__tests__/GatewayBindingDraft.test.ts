import { describe, expect, it, vi } from 'vitest';

import { createGatewayBindingDraft } from '../GatewayBindingDraft';

import type { GatewayMemberBindingDto } from '../../../contracts';

const binding = (memberName = 'new', teamName = 'team'): GatewayMemberBindingDto => ({
  teamName,
  memberName,
  profileId: 'profile',
  profileDisplayName: 'Gateway',
  gatewayUsageRef: 'usage-' + memberName,
  boundAt: '2026-10-20T00:00:00.000Z',
  credentialStatus: 'ready',
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
function setup(
  names = ['new'],
  existing: GatewayMemberBindingDto[] = [],
  mode: 'roster' | 'addition' = 'roster'
) {
  const unbind = vi.fn(async (): Promise<void> => undefined);
  const report = vi.fn();
  const draft = createGatewayBindingDraft(unbind, report);
  draft.update({ teamName: 'team', memberNames: names, mode });
  draft.observe('team', existing);
  return { draft, unbind, report };
}

describe('gateway binding draft ownership', () => {
  it('defers initial provisional observation cleanup until the editor context arrives', async () => {
    const unbind = vi.fn(async (): Promise<void> => undefined);
    const draft = createGatewayBindingDraft(unbind, vi.fn());
    const provisional: GatewayMemberBindingDto = {
      ...binding(),
      managedDraftChange: 'replacement',
      managedModelRoute: 'gateway-new-0123456789ab/fixture-model',
      managed: {
        kind: 'gettok',
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'binding-1',
        keyId: '100',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'fixture-model',
      },
    };
    draft.observe('team', [provisional]);
    await Promise.resolve();
    expect(unbind).not.toHaveBeenCalled();
    draft.update({ teamName: 'team', memberNames: ['new'], mode: 'roster' });
    await Promise.resolve();
    expect(unbind).not.toHaveBeenCalled();
    draft.discard();
    await vi.waitFor(() =>
      expect(unbind).toHaveBeenCalledExactlyOnceWith({
        teamName: 'team',
        memberName: 'new',
        discardDraft: true,
        expectedBinding: {
          gatewayUsageRef: provisional.gatewayUsageRef,
          boundAt: provisional.boundAt,
        },
      })
    );
  });

  it.each(['cancel', 'rename-member', 'rename-team'])(
    'discards only the new exact receipt on %s',
    async (action) => {
      const old = binding('existing');
      const { draft, unbind } = setup(['new', 'existing'], [old]);
      const receipt = await draft.runBinding(async () => binding());
      draft.register(old);
      if (action === 'cancel') draft.discard();
      else
        draft.update({
          teamName: action === 'rename-team' ? 'renamed' : 'team',
          memberNames: ['renamed', 'existing'],
          mode: 'roster',
        });
      await vi.waitFor(() =>
        expect(unbind).toHaveBeenCalledExactlyOnceWith({
          teamName: 'team',
          memberName: 'new',
          discardDraft: true,
          expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
        })
      );
    }
  );

  it('preserves the lead baseline while replacing only the saved teammate roster', async () => {
    const lead = binding('team-lead');
    const removed = binding('removed');
    const { draft, unbind } = setup(['team-lead', 'removed', 'worker'], [lead, removed]);
    draft.markSaved('team', ['worker'], true, ['team-lead']);
    draft.discard();
    await vi.waitFor(() =>
      expect(unbind).toHaveBeenCalledExactlyOnceWith({
        teamName: removed.teamName,
        memberName: removed.memberName,
        discardDraft: true,
        expectedBinding: {
          gatewayUsageRef: removed.gatewayUsageRef,
          boundAt: removed.boundAt,
        },
      })
    );
    expect(unbind).not.toHaveBeenCalledWith(expect.objectContaining({ memberName: 'team-lead' }));
  });

  it('keeps bound members when their saved roster removes another existing member', async () => {
    const removed = binding('removed');
    const { draft, unbind } = setup(['new'], [removed]);
    await draft.runBinding(async () => binding());
    await draft.run(async () => undefined);
    draft.discard();
    await vi.waitFor(() =>
      expect(unbind).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ memberName: 'removed' })
      )
    );
  });

  it('preserves pre-existing bindings if editing the roster is cancelled', async () => {
    const { draft, unbind } = setup([], [binding('existing')]);
    draft.discard();
    await Promise.resolve();
    expect(unbind).not.toHaveBeenCalled();
  });

  it.each(['existing', 'saved'] as const)(
    'does not automatically discard an %s receipt after a picker loses eligibility',
    async (state) => {
      const receipt = binding();
      const { draft, unbind } = setup(['new'], state === 'existing' ? [receipt] : []);
      await draft.runBinding(async () => receipt);
      if (state === 'saved') draft.markSaved('team', ['new']);
      await draft.discardBinding(receipt);
      expect(unbind).not.toHaveBeenCalled();
    }
  );

  it('keeps a Main-confirmed saved managed replacement across editor close', async () => {
    const previous = { ...binding(), managedModelRoute: 'gateway-old/first' };
    const { draft, unbind } = setup(['new'], [previous]);
    const committed = {
      ...binding(),
      gatewayUsageRef: 'gateway-new-source',
      boundAt: '2026-12-06T00:00:01Z',
      managedModelRoute: 'gateway-new/second',
      managedSaved: true as const,
      managed: {
        kind: 'gettok' as const,
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'new-binding',
        keyId: '100',
        revision: 1,
        runtimeId: 'opencode' as const,
        modelId: 'second',
      },
    };
    await draft.runBinding(async () => committed);
    // A later save must not restore the former receipt from an out-of-date
    // binding list after Main has already committed the managed replacement.
    draft.markSaved('team', ['new']);
    draft.discard();
    await Promise.resolve();
    expect(unbind).not.toHaveBeenCalled();
  });

  it('uses the Main-confirmed replacement receipt after a stale binding-list observation', async () => {
    const old = binding();
    const { draft, unbind } = setup(['new'], [old]);
    const committed = {
      ...old,
      gatewayUsageRef: 'main-confirmed-replacement',
      boundAt: '2026-12-06T00:00:01.000Z',
      managedModelRoute: 'gateway-new/second',
      managedSaved: true as const,
      managed: {
        kind: 'gettok' as const,
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'new-binding',
        keyId: '100',
        revision: 1,
        runtimeId: 'opencode' as const,
        modelId: 'second',
      },
    };
    await draft.runBinding(async () => committed);
    draft.observe('team', [old]);
    draft.update({ teamName: 'team', memberNames: [], mode: 'roster' });
    await draft.run(async () => undefined);
    expect(unbind).toHaveBeenCalledExactlyOnceWith({
      teamName: 'team',
      memberName: 'new',
      discardDraft: true,
      retireSaved: true,
      expectedBinding: {
        gatewayUsageRef: committed.gatewayUsageRef,
        boundAt: committed.boundAt,
      },
    });
  });

  it('accepts a genuinely newer external source before retiring a removed participant', async () => {
    const old = binding();
    const { draft, unbind } = setup(['new'], [old]);
    const saved = {
      ...old,
      gatewayUsageRef: 'first-saved-source',
      boundAt: '2026-12-06T00:00:01.000Z',
      managedSaved: true as const,
      managed: {
        kind: 'gettok' as const,
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'first-binding',
        keyId: '100',
        revision: 1,
        runtimeId: 'opencode' as const,
        modelId: 'first',
      },
    };
    const response = deferred<GatewayMemberBindingDto>();
    const registering = draft.runBinding(() => response.promise);
    const external = {
      ...saved,
      gatewayUsageRef: 'newer-external-source',
      boundAt: '2026-12-06T00:00:02.000Z',
      managed: { ...saved.managed, bindingId: 'external-binding', modelId: 'second' },
    };
    draft.observe('team', [external]);
    // The older committed response arrives after the newer list observation.
    response.resolve(saved);
    await registering;
    draft.update({ teamName: 'team', memberNames: [], mode: 'roster' });
    await draft.run(async () => undefined);
    expect(unbind).toHaveBeenCalledExactlyOnceWith({
      teamName: 'team',
      memberName: 'new',
      discardDraft: true,
      retireSaved: true,
      expectedBinding: {
        gatewayUsageRef: external.gatewayUsageRef,
        boundAt: external.boundAt,
      },
    });
  });

  it('still retires an unsaved managed replacement without Main saved proof', async () => {
    const old = binding();
    const { draft, unbind } = setup(['new'], [old]);
    const provisional = {
      ...old,
      gatewayUsageRef: 'new-unsaved-source',
      boundAt: '2026-12-06T00:00:01Z',
      managedModelRoute: 'gateway-new/second',
      managed: {
        kind: 'gettok' as const,
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'provisional-binding',
        keyId: '101',
        revision: 1,
        runtimeId: 'opencode' as const,
        modelId: 'second',
      },
    };
    await draft.runBinding(async () => provisional);
    draft.discard();
    await vi.waitFor(() =>
      expect(unbind).toHaveBeenCalledExactlyOnceWith({
        teamName: 'team',
        memberName: 'new',
        discardDraft: true,
        expectedBinding: {
          gatewayUsageRef: provisional.gatewayUsageRef,
          boundAt: provisional.boundAt,
        },
      })
    );
  });

  it('accepts the saved rollback receipt after observing and discarding a provisional replacement', async () => {
    const original = binding();
    const { draft, unbind } = setup(['new'], [original]);
    const provisional = {
      ...original,
      gatewayUsageRef: 'provisional-replacement',
      boundAt: '2026-12-06T00:00:01.000Z',
      managedDraftChange: 'replacement' as const,
    };
    draft.observe('team', [provisional]);
    await draft.discardBinding(provisional);
    expect(unbind).toHaveBeenCalledOnce();

    // Main has rolled back the draft. Its older saved receipt is authoritative;
    // the discarded provisional choice must not suppress it as a stale list read.
    draft.observe('team', [original]);
    draft.discard();
    await Promise.resolve();
    expect(unbind).toHaveBeenCalledOnce();
  });

  it('keeps the saved source when repeated selection renews only its receipt timestamp', async () => {
    const original = binding();
    const { draft, unbind } = setup(['new'], [original]);
    const repeated = await draft.runBinding(async () => ({
      ...original,
      boundAt: '2026-10-21T00:00:00.000Z',
    }));
    await draft.discardBinding(repeated);
    expect(unbind).not.toHaveBeenCalled();
  });

  it('preserves a newer same-source saved receipt after a stale detach acknowledgement', async () => {
    const original = binding();
    const { draft, unbind } = setup(['new'], [original]);
    const renewed = {
      ...original,
      boundAt: '2026-10-21T00:00:00.000Z',
    };
    await draft.runBinding(async () => renewed);
    draft.markDetached(original);
    await draft.runBinding(async () => renewed);
    await draft.discardBinding(renewed);
    expect(unbind).not.toHaveBeenCalled();
  });

  it('owns a new same-source receipt after the exact saved renewal is detached', async () => {
    const original = binding();
    const { draft, unbind } = setup(['new'], [original]);
    const renewed = {
      ...original,
      boundAt: '2026-10-21T00:00:00.000Z',
    };
    await draft.runBinding(async () => renewed);
    draft.markDetached(renewed);
    const replacement = {
      ...renewed,
      boundAt: '2026-10-22T00:00:00.000Z',
    };
    await draft.runBinding(async () => replacement);
    await draft.discardBinding(replacement);
    expect(unbind).toHaveBeenCalledExactlyOnceWith({
      teamName: 'team',
      memberName: 'new',
      discardDraft: true,
      expectedBinding: {
        gatewayUsageRef: replacement.gatewayUsageRef,
        boundAt: replacement.boundAt,
      },
    });
  });

  it.each(['save', 'observed-renewal', 'stale-observation'] as const)(
    'preserves the exact renewed receipt through %s before detaching it',
    async (mode) => {
      const original = binding();
      const { draft, unbind } = setup(['new'], [original]);
      const renewed = {
        ...original,
        boundAt: '2026-10-21T00:00:00.000Z',
      };
      if (mode === 'observed-renewal') draft.observe('team', [renewed]);
      else {
        await draft.runBinding(async () => renewed);
        if (mode === 'stale-observation') draft.observe('team', [original]);
        draft.markSaved('team', ['new']);
      }
      draft.markDetached(renewed);
      const replacement = {
        ...renewed,
        boundAt: '2026-10-22T00:00:00.000Z',
      };
      await draft.runBinding(async () => replacement);
      await draft.discardBinding(replacement);
      expect(unbind).toHaveBeenCalledExactlyOnceWith({
        teamName: 'team',
        memberName: 'new',
        discardDraft: true,
        expectedBinding: {
          gatewayUsageRef: replacement.gatewayUsageRef,
          boundAt: replacement.boundAt,
        },
      });
    }
  );

  it('owns a changed source after the participant was saved during this editing session', async () => {
    const { draft, unbind } = setup();
    const saved = await draft.runBinding(async () => binding());
    draft.markSaved('team', ['new']);
    const replacement = await draft.runBinding(async () => ({
      ...saved,
      gatewayUsageRef: 'replacement-for-saved-source',
      boundAt: '2026-10-21T00:00:00.000Z',
    }));
    await draft.discardBinding(replacement);
    expect(unbind).toHaveBeenCalledExactlyOnceWith({
      teamName: replacement.teamName,
      memberName: replacement.memberName,
      discardDraft: true,
      expectedBinding: {
        gatewayUsageRef: replacement.gatewayUsageRef,
        boundAt: replacement.boundAt,
      },
    });
  });

  it('discards only its exact still-provisional receipt after late picker cancellation', async () => {
    const { draft, unbind } = setup();
    const old = await draft.runBinding(async () => binding());
    const current = await draft.runBinding(async () => ({
      ...binding(),
      gatewayUsageRef: 'replacement-usage',
      boundAt: '2026-10-21T00:00:00.000Z',
    }));
    await draft.discardBinding(old);
    expect(unbind).not.toHaveBeenCalled();
    await draft.discardBinding(current);
    expect(unbind).toHaveBeenCalledExactlyOnceWith({
      teamName: 'team',
      memberName: 'new',
      discardDraft: true,
      expectedBinding: { gatewayUsageRef: current.gatewayUsageRef, boundAt: current.boundAt },
    });
  });

  it('preserves a receipt saved after cleanup is requested but before network dispatch', async () => {
    const { draft, unbind } = setup();
    const receipt = await draft.runBinding(async () => binding());
    const cleanup = draft.discardBinding(receipt);
    draft.markSaved('team', ['new']);
    await cleanup;
    expect(unbind).not.toHaveBeenCalled();
  });

  it('reports failed disposal when an authoritative read replaces the DTO for the same receipt', async () => {
    const candidate = { ...binding(), managedDraftChange: 'replacement' as const };
    const { draft, unbind } = setup();
    draft.register(candidate);
    const gate = deferred<void>();
    unbind.mockImplementationOnce(() => gate.promise);
    const disposal = draft.discardBinding(candidate);
    const result = expect(disposal).rejects.toThrow('still requires cleanup');
    await vi.waitFor(() => expect(unbind).toHaveBeenCalledOnce());
    draft.observe('team', [{ ...candidate }]);
    gate.reject(new Error('TEST cleanup unavailable'));
    await result;
    expect(draft.getCleanupState('team').error).toBe('TEST cleanup unavailable');
    await draft.retryCleanup('team');
    expect(draft.getCleanupState('team').error).toBeNull();
  });

  it('retains failed exact cleanup for retry without reporting a canceled receipt as retired', async () => {
    const { draft, unbind, report } = setup();
    const receipt = await draft.runBinding(async () => binding());
    unbind.mockRejectedValueOnce(new Error('fixture retirement unavailable'));
    await expect(draft.discardBinding(receipt)).rejects.toThrow('still requires cleanup');
    expect(report).toHaveBeenCalledOnce();
    await draft.discardBinding(receipt);
    expect(unbind).toHaveBeenCalledTimes(2);
  });

  it('rejects failed cleanup even when a fresh DTO represents the same receipt', async () => {
    const { draft, unbind } = setup();
    const receipt: GatewayMemberBindingDto = {
      ...binding(),
      managedDraftChange: 'replacement',
    };
    draft.register(receipt);
    const gate = deferred<void>();
    unbind.mockImplementationOnce(() => gate.promise);
    const cleanup = draft.discardBinding(receipt);
    const rejected = expect(cleanup).rejects.toThrow('still requires cleanup');
    await vi.waitFor(() => expect(unbind).toHaveBeenCalledOnce());
    draft.register({ ...receipt });
    gate.reject(new Error('cleanup unavailable'));
    await rejected;
    expect(draft.getCleanupState('team').error).toBe('cleanup unavailable');
    await draft.retryCleanup('team');
    expect(unbind).toHaveBeenCalledTimes(2);
  });

  it('does not let an older cleanup completion release a newer failed cleanup', async () => {
    const { draft, unbind } = setup();
    const old: GatewayMemberBindingDto = { ...binding(), managedDraftChange: 'replacement' };
    const newer = { ...old, boundAt: '2026-10-21T00:00:00.000Z' };
    const oldGate = deferred<void>();
    const newGate = deferred<void>();
    unbind
      .mockImplementationOnce(() => oldGate.promise)
      .mockImplementationOnce(() => newGate.promise);
    draft.register(old);
    const first = draft.discardBinding(old);
    await vi.waitFor(() => expect(unbind).toHaveBeenCalledOnce());
    draft.register(newer);
    const second = draft.discardBinding(newer);
    const rejected = expect(second).rejects.toThrow('still requires cleanup');
    await vi.waitFor(() => expect(unbind).toHaveBeenCalledTimes(2));
    oldGate.resolve();
    await first;
    newGate.reject(new Error('new cleanup unavailable'));
    await rejected;
    const save = vi.fn();
    await expect(draft.run(save)).rejects.toThrow('Refresh gateway funding');
    expect(save).not.toHaveBeenCalled();
    await draft.retryCleanup('team');
    expect(unbind).toHaveBeenCalledTimes(3);
  });

  it.each([true, false])(
    'waits for an in-flight save after close (success=%s)',
    async (success) => {
      const { draft, unbind } = setup();
      await draft.runBinding(async () => binding());
      const gate = deferred<void>();
      const save = draft.run(() => gate.promise);
      const result = save.catch((error) => error);
      draft.discard();
      await Promise.resolve();
      expect(unbind).not.toHaveBeenCalled();
      if (success) gate.resolve();
      else gate.reject(new Error('save failed'));
      await result;
      expect(unbind).toHaveBeenCalledTimes(success ? 0 : 1);
    }
  );

  it('discards a late binding response when the form has already closed', async () => {
    const { draft, unbind } = setup();
    const gate = deferred<GatewayMemberBindingDto>();
    const pending = draft.runBinding(() => gate.promise);
    draft.discard();
    expect(unbind).not.toHaveBeenCalled();
    gate.resolve(binding());
    await pending;
    expect(unbind).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ memberName: 'new' }));
  });

  it('keeps individually added members after a later addition fails', async () => {
    const { draft, unbind } = setup(['first', 'second'], [], 'addition');
    await draft.runBinding(async () => binding('first'));
    await draft.runBinding(async () => binding('second'));
    await expect(
      draft.run(async () => {
        draft.markSaved('team', ['first']);
        throw new Error('second failed');
      }, [])
    ).rejects.toThrow('second failed');
    draft.discard();
    await vi.waitFor(() =>
      expect(unbind).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ memberName: 'second' })
      )
    );
  });

  it('commits a persisted roster even if its subsequent launch fails', async () => {
    const { draft, unbind } = setup(['new'], [binding('removed')]);
    await draft.runBinding(async () => binding());
    await expect(
      draft.run(async () => {
        draft.markSaved('team', ['new'], true);
        draft.discard();
        throw new Error('launch failed');
      }, [])
    ).rejects.toThrow('launch failed');
    expect(unbind).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ memberName: 'removed' })
    );
  });

  it('waits for an in-flight save before deciding whether to unbind its receipt', async () => {
    const { draft, unbind } = setup();
    const receipt = await draft.runBinding(async () => binding());
    const gate = deferred<void>();
    const saving = draft.run(async () => {
      await gate.promise;
    });
    const cleanup = draft.discardBinding(receipt);
    await Promise.resolve();
    expect(unbind).not.toHaveBeenCalled();
    gate.resolve();
    await saving;
    await cleanup;
    expect(unbind).not.toHaveBeenCalled();
  });

  it('retires the exact owned receipt when roster save observes a list copy during cleanup', async () => {
    const original = binding();
    const { draft, unbind } = setup(['new'], [original]);
    const receipt = await draft.runBinding(async () => ({
      ...original,
      gatewayUsageRef: 'replacement-usage',
      boundAt: '2026-10-21T00:00:00.000Z',
    }));
    draft.observe('team', [{ ...receipt }]);
    draft.update({ teamName: 'team', memberNames: [], mode: 'roster' });
    const gate = deferred<void>();
    const saving = draft.run(() => gate.promise);
    await Promise.resolve();
    expect(unbind).not.toHaveBeenCalled();
    gate.resolve();
    await saving;
    expect(unbind).toHaveBeenCalledExactlyOnceWith({
      teamName: receipt.teamName,
      memberName: receipt.memberName,
      discardDraft: true,
      expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
    });
  });

  it('retires both the provisional receipt and a distinct stale list receipt after roster removal', async () => {
    const original = binding();
    const { draft, unbind } = setup(['new'], [original]);
    const provisional = await draft.runBinding(async () => ({
      ...original,
      gatewayUsageRef: 'new-provisional',
      boundAt: '2026-10-21T00:00:00.000Z',
    }));
    // Main's list still shows the original saved source.
    draft.observe('team', [original]);
    draft.update({ teamName: 'team', memberNames: [], mode: 'roster' });
    const gate = deferred<void>();
    const saving = draft.run(() => gate.promise);
    await Promise.resolve();
    expect(unbind).not.toHaveBeenCalled();
    gate.resolve();
    await saving;
    expect(unbind).toHaveBeenCalledTimes(2);
    for (const receipt of [original, provisional])
      expect(unbind).toHaveBeenCalledWith({
        teamName: receipt.teamName,
        memberName: receipt.memberName,
        discardDraft: true,
        expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
      });
  });

  it('cleans an unsaved receipt when the overlapping save fails', async () => {
    const { draft, unbind } = setup();
    const receipt = await draft.runBinding(async () => binding());
    const gate = deferred<void>();
    const saving = draft.run(async () => {
      await gate.promise;
      throw new Error('synthetic failed save');
    });
    const rejected = expect(saving).rejects.toThrow('synthetic failed save');
    const cleanup = draft.discardBinding(receipt);
    await Promise.resolve();
    expect(unbind).not.toHaveBeenCalled();
    gate.resolve();
    await rejected;
    await cleanup;
    expect(unbind).toHaveBeenCalledExactlyOnceWith({
      teamName: receipt.teamName,
      memberName: receipt.memberName,
      discardDraft: true,
      expectedBinding: { gatewayUsageRef: receipt.gatewayUsageRef, boundAt: receipt.boundAt },
    });
  });

  it('keeps failed cleanup for team A without blocking team B', async () => {
    const { draft, unbind } = setup();
    await draft.runBinding(async () => binding('new', 'team'));
    unbind.mockRejectedValueOnce(new Error('team A cleanup unavailable'));
    draft.update({ teamName: 'another', memberNames: ['new'], mode: 'roster' });
    await vi.waitFor(() =>
      expect(draft.getCleanupState('team').error).toBe('team A cleanup unavailable')
    );
    expect(draft.getCleanupState('another').error).toBeNull();
    expect(draft.getCleanupState('another').pending).toBe(false);
    await draft.retryCleanup('another');
    expect(unbind).toHaveBeenCalledTimes(1);
    await draft.retryCleanup('team');
    expect(unbind).toHaveBeenCalledTimes(2);
    expect(draft.getCleanupState('team').error).toBeNull();
  });

  it('reports failed cleanup without hiding a save error and retries only its own receipt', async () => {
    const { draft, unbind, report } = setup();
    await draft.runBinding(async () => binding());
    unbind.mockRejectedValueOnce(new Error('cleanup failed'));
    await expect(
      draft.run(async () => {
        draft.discard();
        throw new Error('save failed');
      })
    ).rejects.toThrow('save failed');
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'cleanup failed' }));
    draft.discard();
    await vi.waitFor(() => expect(unbind).toHaveBeenCalledTimes(2));
  });
});

it('cleans a replacement receipt when an older cleanup for the same member is still pending', async () => {
  const { draft, unbind } = setup();
  const oldCleanup = deferred<void>();
  const newBinding = deferred<GatewayMemberBindingDto>();
  await draft.runBinding(async () => binding());
  unbind.mockImplementationOnce(() => oldCleanup.promise);
  draft.update({ teamName: 'team', memberNames: [], mode: 'roster' });
  await vi.waitFor(() => expect(unbind).toHaveBeenCalledTimes(1));
  draft.update({ teamName: 'team', memberNames: ['new'], mode: 'roster' });
  const pending = draft.runBinding(() => newBinding.promise);
  draft.discard();
  const replacement = { ...binding(), boundAt: '2026-10-20T00:00:01.000Z' };
  newBinding.resolve(replacement);
  try {
    await vi.waitFor(() => expect(unbind).toHaveBeenCalledTimes(2));
    expect(unbind).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedBinding: {
          gatewayUsageRef: replacement.gatewayUsageRef,
          boundAt: replacement.boundAt,
        },
      })
    );
  } finally {
    oldCleanup.resolve();
    await pending;
  }
});

it('discards a cancelled late binding even if the same dialog was reopened for the same owner', async () => {
  const { draft, unbind } = setup();
  const gate = deferred<GatewayMemberBindingDto>();
  const pending = draft.runBinding(() => gate.promise);
  draft.discard();
  draft.update({ teamName: 'team', memberNames: ['new'], mode: 'roster' });
  draft.observe('team', []);
  gate.resolve(binding());
  await pending;
  expect(unbind).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ memberName: 'new' }));
});

it('retains a staged managed detach as a reversible cleanup receipt until saved', async () => {
  const previous = {
    ...binding('existing'),
    managedModelRoute: 'gateway-team-lead-0123456789ab/fixture-model',
    managed: {
      kind: 'gettok' as const,
      accountId: '1',
      grantId: 'grant',
      bindingId: 'binding',
      keyId: 'key',
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId: 'fixture-model',
    },
  };
  const { draft, unbind } = setup(['existing'], [previous]);
  draft.markDetached(previous);
  draft.discard();
  await vi.waitFor(() =>
    expect(unbind).toHaveBeenCalledExactlyOnceWith({
      teamName: previous.teamName,
      memberName: previous.memberName,
      discardDraft: true,
      expectedBinding: {
        gatewayUsageRef: previous.gatewayUsageRef,
        boundAt: previous.boundAt,
      },
    })
  );
});

it('releases a managed draft receipt only after Main confirms the saved model', async () => {
  const candidate = {
    ...binding('existing'),
    managedDraftChange: 'replacement' as const,
    managedModelRoute: 'gateway-team-lead-0123456789ab/fixture-model',
    managed: {
      kind: 'gettok' as const,
      accountId: '1',
      grantId: 'grant',
      bindingId: 'binding',
      keyId: 'key',
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId: 'fixture-model',
    },
  };
  const { draft, unbind } = setup(['existing'], [binding('existing')]);
  draft.register(candidate);
  draft.reconcile('team', ['existing'], [{ ...candidate, managedDraftChange: undefined }]);
  draft.discard();
  await Promise.resolve();
  expect(unbind).not.toHaveBeenCalled();
});
