import { READINESS_EPOCH_MAX_MS } from '@agent-teams/legacy-agent-host/management/readiness-epoch';
import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import {
  createHostTeamResume,
  HostTeamResumeRefused,
  HostTeamResumeUnavailable,
  isInterruptedHostResume,
  latestHostCheckpointContinuation,
} from '@renderer/components/team/dialogs/createHostTeamResume';
import { describe, expect, it, vi } from 'vitest';

import type {
  AgentBackendApi,
  BackendLaunchConfigurationView,
  BackendLaunchRestorations,
  BackendMemberCheckpoints,
  BackendOperationRequest,
  BackendOperationResult,
} from '@features/agent-backend/contracts';
import type { TeamCreateRequest } from '@shared/types';

function fixture() {
  const handle = { handleId: 'TEST-resume-handle' };
  const teamName = hostTeamSelectionKey(handle.handleId);
  const saved: TeamCreateRequest = {
    teamName,
    cwd: '/TEST-resume-project',
    prompt: 'TEST original request',
    members: [{ name: 'TEST-worker', role: 'worker' }],
    savedSettingsFingerprint: 'a'.repeat(64),
  };
  const configuration: BackendLaunchConfigurationView = {
    launch: {
      launchId: 'TEST-launch',
      rosterRevision: 'TEST-roster',
      status: 'failed',
      ready: 0,
      expected: 1,
      retryCapability: 'same-binding-no-allocation-only',
      members: [
        {
          memberId: 'TEST-member',
          generation: 'TEST-generation',
          attemptId: 'TEST-attempt',
          status: 'failed',
          nativeReady: false,
          usable: false,
          controlAvailable: false,
          noAllocation: false,
          reason: 'TEST-stopped',
        },
      ],
    },
    members: [{ memberId: 'TEST-member', label: 'TEST-worker', role: 'member', selected: null }],
  };
  const availability: BackendMemberCheckpoints = {
    memberId: 'TEST-member',
    sourceGeneration: 'TEST-generation',
    status: 'owner-eligible',
    reason: 'native-backing-unverified',
    nativeBacking: 'unverified',
    checkpoints: [
      {
        checkpointId: 'TEST-checkpoint',
        reference: `cp1-${'b'.repeat(64)}`,
        status: 'owner-eligible',
        reason: 'native-backing-unverified',
      },
    ],
  };
  let current = true;
  const ledger: BackendLaunchRestorations = {
    launchId: 'TEST-launch',
    rosterRevision: 'TEST-roster',
    preparations: [],
    restorations: [],
  };
  const fault = {
    prepareAck: false,
    restoreAck: false,
    refuseMember: '',
    advanceRevision: false,
    proofMismatch: '' as '' | 'resumeId' | 'commandId',
  };
  const getSavedRequest = vi.fn(async () => structuredClone(saved));
  const invoke = vi.fn(
    async (request: BackendOperationRequest): Promise<BackendOperationResult> => {
      if (request.operation === 'team.launch.configuration.read')
        return { ok: true, value: structuredClone(configuration) };
      if (request.operation === 'team.launch.read')
        return { ok: true, value: structuredClone(configuration.launch) };
      if (request.operation === 'runtime.checkpoints.read')
        return {
          ok: true,
          value: { ...structuredClone(availability), memberId: request.payload.memberId },
        };
      if (request.operation === 'team.launch.restorations.read')
        return {
          ok: true,
          value: structuredClone(ledger),
        };
      if (request.operation === 'team.launch.resume.prepare') {
        let prepared = ledger.preparations.find(
          (entry) => entry.resumeId === request.payload.resumeId
        );
        if (!prepared) {
          prepared = {
            resumeId: request.payload.resumeId,
            rosterRevision: request.payload.rosterRevision,
            members: request.payload.members.map((member) => ({ ...member, requested: false })),
          };
          ledger.preparations.push(prepared);
        }
        if (fault.prepareAck) {
          fault.prepareAck = false;
          throw new Error('TEST prepare ACK lost');
        }
        return { ok: true, value: structuredClone(prepared) };
      }
      if (request.operation === 'runtime.restore') {
        const prepared = ledger.preparations.find(
          (entry) => entry.resumeId === request.payload.resumeId
        )!;
        const member = prepared.members.find((entry) => entry.commandId === request.commandId)!;
        if (fault.refuseMember === member.memberId)
          return { ok: false, code: 'hold', outcome: 'rejected' } as BackendOperationResult;
        member.requested = true;
        if (fault.restoreAck) throw new Error('TEST restore ACK lost before selection');
        const generation = `TEST-restored-${member.memberId}`;
        ledger.restorations.push({
          ...member,
          selectedGeneration: generation,
          current: true,
          phase: 'allocated',
          custody: 'owned',
          attached: true,
        });
        const selected = configuration.launch.members.find(
          (entry) => entry.memberId === member.memberId
        )!;
        Object.assign(selected, { generation, nativeReady: true, usable: true, status: 'ready' });
        availability.sourceGeneration = generation;
        if (fault.advanceRevision) {
          ledger.rosterRevision = 'TEST-live-restored-roster';
          configuration.launch.rosterRevision = ledger.rosterRevision;
          if (fault.proofMismatch === 'resumeId')
            ledger.preparations[0].resumeId = 'TEST-foreign-preparation';
          if (fault.proofMismatch === 'commandId')
            ledger.preparations[0].members[0].commandId = 'TEST-foreign-command';
        }
        return {
          ok: true,
          value: {
            memberId: member.memberId,
            generation,
            phase: 'allocated',
            sealed: false,
            custody: 'owned',
            nativeReady: true,
            attached: true,
            inputs: [],
            interactions: [],
          },
        };
      }
      throw new Error(`Unexpected effect: ${request.operation}`);
    }
  );
  const backend: AgentBackendApi = {
    getConnections: vi.fn(async () => ({
      state: 'ready' as const,
      bindings: [
        {
          handle,
          label: 'TEST-team',
          members: [{ memberId: 'TEST-member', label: 'TEST-worker' }],
        },
      ],
    })),
    invoke,
  };
  const controller = createHostTeamResume({
    backend,
    teamName,
    current: () => current,
    getSavedRequest,
  });
  return {
    controller,
    backend,
    invoke,
    getSavedRequest,
    saved,
    configuration,
    availability,
    ledger,
    fault,
    teamName,
    leave: () => {
      current = false;
    },
  };
}

describe('latest Host checkpoint continuation', () => {
  type Reason = BackendMemberCheckpoints['reason'];
  // Each entry is the owner reason of one checkpoint, in capture order (oldest first).
  const member = (memberId: string, reasons: Reason[], memberReason?: Reason) => {
    const eligible = reasons.includes('native-backing-unverified');
    return {
      memberId,
      label: memberId,
      availability: {
        memberId,
        sourceGeneration: `${memberId}-generation`,
        status: eligible ? ('owner-eligible' as const) : ('unavailable' as const),
        reason: memberReason ?? (eligible ? 'native-backing-unverified' : 'checkpoint-unavailable'),
        nativeBacking: 'unverified' as const,
        checkpoints: reasons.map((reason, index) => ({
          checkpointId: `${memberId}-${index}`,
          reference: `${memberId}-${index}`,
          status:
            reason === 'native-backing-unverified'
              ? ('owner-eligible' as const)
              : ('unavailable' as const),
          reason,
        })),
      },
    };
  };
  const eligible = 'native-backing-unverified' as const;

  it("continues each member's newest checkpoint", () => {
    expect(
      latestHostCheckpointContinuation({
        members: [member('lead', [eligible, eligible, eligible]), member('alice', [eligible])],
      })
    ).toEqual({ kind: 'resume', selections: { lead: 'lead-2', alice: 'alice-0' } });
  });

  it.each(['payload-unavailable', 'configuration-changed', 'checkpoint-invalid'] as const)(
    'never falls back to an older checkpoint when the newest is %s',
    (reason) => {
      expect(
        latestHostCheckpointContinuation({
          members: [member('lead', [eligible]), member('alice', [eligible, reason])],
        })
      ).toEqual({ kind: 'unavailable' });
    }
  );

  it.each(['custody-unreleased', 'sibling-unreleased', 'generation-conflict'] as const)(
    'waits while a member is still stopping (%s)',
    (reason) => {
      expect(
        latestHostCheckpointContinuation({
          members: [member('lead', [eligible]), member('alice', [eligible, reason])],
        })
      ).toEqual({ kind: 'wait' });
      // Custody is reported for the member before any checkpoint is listed.
      expect(
        latestHostCheckpointContinuation({
          members: [member('lead', [eligible]), member('alice', [], reason)],
        })
      ).toEqual({ kind: 'wait' });
    }
  );

  it('is interrupted only once every restored member ended and others were never requested', () => {
    const member = (memberId: string, requested: boolean) => ({
      memberId,
      commandId: `TEST-command-${memberId}`,
      reference: `TEST-reference-${memberId}`,
      sourceGeneration: 'TEST-source',
      requested,
    });
    const interrupted = (custody: 'released' | 'owned', restRequested: boolean) => {
      const first = member('TEST-first', true);
      const members = [first, member('TEST-second', restRequested)];
      const { launch } = fixture().configuration;
      const rows = {
        launchId: 'TEST-launch',
        rosterRevision: 'TEST-roster',
        preparations: [{ resumeId: 'TEST-resume', rosterRevision: 'TEST-roster', members }],
        restorations: [
          {
            ...first,
            selectedGeneration: 'TEST-selected',
            current: true,
            phase: 'closed',
            custody,
            attached: false,
          },
        ],
      } as unknown as BackendLaunchRestorations;
      return isInterruptedHostResume(rows, launch);
    };
    expect(interrupted('released', false)).toBe(true);
    // A session still held, or a request with an unknown outcome, is never stopped by a launch.
    expect(interrupted('owned', false)).toBe(false);
    expect(interrupted('released', true)).toBe(false);
  });

  it('is an ordinary launch without any restorable history', () => {
    expect(
      latestHostCheckpointContinuation({ members: [member('lead', [], 'unsupported')] })
    ).toEqual({ kind: 'unavailable' });
    expect(latestHostCheckpointContinuation({ members: [member('lead', [])] })).toEqual({
      kind: 'unavailable',
    });
    expect(latestHostCheckpointContinuation({ members: [] })).toEqual({ kind: 'unavailable' });
  });
});

describe('Host team Resume source', () => {
  it('publishes all explicit member choices before effects and resumes each original command', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    f.configuration.launch.members.push({
      ...f.configuration.launch.members[0],
      memberId: 'TEST-second',
    });
    f.configuration.members.push({
      ...f.configuration.members[0],
      memberId: 'TEST-second',
      label: 'TEST-second',
    });
    const source = await f.controller.read();
    const result = await f.controller.submit(source);
    expect(result.ready).toBe(true);
    const commands = f.invoke.mock.calls.map(([request]) => request);
    const prepareIndex = commands.findIndex(
      (request) => request.operation === 'team.launch.resume.prepare'
    );
    const restores = commands.filter((request) => request.operation === 'runtime.restore');
    expect(prepareIndex).toBeLessThan(
      commands.findIndex((request) => request.operation === 'runtime.restore')
    );
    expect(f.ledger.preparations[0].members).toHaveLength(2);
    expect(restores.map((request) => request.commandId)).toEqual(
      f.ledger.preparations[0].members.map((member) => member.commandId)
    );
    expect(
      restores.every((request) => request.payload.resumeId === f.ledger.preparations[0].resumeId)
    ).toBe(true);
  });

  it('prepares a fresh map after a Stop closed the previous one for the same selection', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    const source = await f.controller.read();
    f.fault.refuseMember = f.ledger.preparations[0]?.members[0]?.memberId ?? source.members[0].memberId;
    await f.controller.submit(source).catch(() => undefined);
    // The Host keeps the closed map; resubmitting its resumeId would return it unchanged.
    f.fault.refuseMember = '';
    const closed = f.ledger.preparations[0];
    for (const member of closed.members) Object.assign(member, { requested: true, refused: 'stopped' });
    const reopened = createHostTeamResume({
      backend: f.backend,
      teamName: f.teamName,
      current: () => true,
      getSavedRequest: f.getSavedRequest,
    });
    const result = await reopened.submit(await reopened.read());
    expect(f.ledger.preparations).toHaveLength(2);
    expect(f.ledger.preparations[1].resumeId).not.toBe(closed.resumeId);
    expect(result.ready).toBe(true);
  });

  it('drops its retained intent when a Stop closed even one row of that map', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    const source = await f.controller.read();
    f.fault.refuseMember = source.members[0].memberId;
    await f.controller.submit(source).catch(() => undefined);
    f.fault.refuseMember = '';
    Object.assign(f.ledger.preparations[0].members[0], { requested: true, refused: 'stopped' });
    const result = await f.controller.submit(await f.controller.read());
    expect(f.ledger.preparations).toHaveLength(2);
    expect(result.ready).toBe(true);
  });

  it('does not prepare again a map the owner refused for a reason other than a Stop', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    const source = await f.controller.read();
    f.fault.refuseMember = source.members[0].memberId;
    await f.controller.submit(source).catch(() => undefined);
    f.fault.refuseMember = '';
    for (const member of f.ledger.preparations[0].members)
      Object.assign(member, { requested: true, refused: 'conflict' });
    const reopened = createHostTeamResume({
      backend: f.backend,
      teamName: f.teamName,
      current: () => true,
      getSavedRequest: f.getSavedRequest,
    });
    await expect(reopened.submit(await reopened.read())).rejects.toBeInstanceOf(
      HostTeamResumeRefused
    );
    expect(f.ledger.preparations).toHaveLength(1);
  });

  it('finishes the exact prepared Resume after its technical generation advances the live roster revision', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    f.fault.advanceRevision = true;
    const source = await f.controller.read();
    const result = await f.controller.submit(source);
    expect(result.ready).toBe(true);
    expect(result.restorations.rosterRevision).toBe('TEST-live-restored-roster');
    expect(result.restorations.preparations[0].rosterRevision).toBe('TEST-roster');
    expect(source.configuration.launch.rosterRevision).toBe('TEST-roster');
    expect(
      f.invoke.mock.calls.filter(([request]) => request.operation === 'runtime.restore')
    ).toHaveLength(1);
  });

  it.each(['resumeId', 'commandId'] as const)(
    'does not accept a different immutable %s across a live roster transition',
    async (field) => {
      vi.stubGlobal('crypto', webcrypto);
      const f = fixture();
      f.fault.advanceRevision = true;
      f.fault.proofMismatch = field;
      const source = await f.controller.read();
      await expect(f.controller.submit(source)).rejects.toThrow(
        'Saved team state status unavailable'
      );
      expect(
        f.invoke.mock.calls.filter(([request]) => request.operation === 'runtime.restore')
      ).toHaveLength(1);
    }
  );

  it('continues the latest owner-eligible checkpoint of every member without a choice', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    const [first] = f.availability.checkpoints;
    const reference = (digit: string) => `cp1-${digit.repeat(64)}`;
    f.availability.checkpoints = [
      first,
      { ...first, checkpointId: 'TEST-middle', reference: reference('d') },
      { ...first, checkpointId: 'TEST-newest', reference: reference('c') },
    ];
    const source = await f.controller.read();
    expect(await f.controller.submit(source)).toMatchObject({ ready: true });
    const restored = f.invoke.mock.calls.flatMap(([request]) =>
      request.operation === 'runtime.restore' ? [request.payload.reference] : []
    );
    expect(restored).toEqual([reference('c')]);
    expect(f.ledger.preparations[0].members.map((member) => member.reference)).toEqual([
      reference('c'),
    ]);
  });

  it('starts no effect when a member has no restorable checkpoint', async () => {
    const f = fixture();
    f.availability.status = 'unavailable';
    f.availability.reason = 'checkpoint-unavailable';
    f.availability.checkpoints[0].status = 'unavailable';
    f.availability.checkpoints[0].reason = 'payload-unavailable';
    const source = await f.controller.read();
    expect(latestHostCheckpointContinuation(source)).toEqual({ kind: 'unavailable' });
    await expect(f.controller.submit(source)).rejects.toThrow('Saved team state is unavailable');
    expect(
      f.invoke.mock.calls.some(
        ([request]) =>
          request.operation === 'runtime.restore' ||
          request.operation === 'team.launch.resume.prepare'
      )
    ).toBe(false);
  });

  it('reports a definitive prepare refusal so Launch can fall back to an ordinary start', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    const invoke = f.invoke.getMockImplementation()!;
    f.invoke.mockImplementation(
      async (request): Promise<BackendOperationResult> =>
        request.operation === 'team.launch.resume.prepare'
          ? { ok: false, outcome: 'rejected', code: 'hold' }
          : invoke(request)
    );
    const source = await f.controller.read();
    await expect(f.controller.submit(source)).rejects.toBeInstanceOf(HostTeamResumeRefused);
    expect(f.controller.hasSubmitted()).toBe(false);
    expect(f.invoke.mock.calls.some(([request]) => request.operation === 'runtime.restore')).toBe(
      false
    );
  });

  it('recovers a lost prepare ACK with the same immutable map before native effects', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    f.fault.prepareAck = true;
    const source = await f.controller.read();
    expect((await f.controller.submit(source)).ready).toBe(false);
    expect(f.ledger.preparations[0].members[0].requested).toBe(false);
    const original = structuredClone(f.ledger.preparations[0]);
    const reopened = createHostTeamResume({
      backend: f.backend,
      teamName: f.teamName,
      current: () => true,
      getSavedRequest: f.getSavedRequest,
    });
    const renewed = await reopened.read();
    expect((await reopened.submit(renewed)).ready).toBe(true);
    const preparations = f.invoke.mock.calls.filter(
      ([request]) => request.operation === 'team.launch.resume.prepare'
    );
    expect(preparations).toHaveLength(2);
    expect(preparations[1][0]).toEqual(preparations[0][0]);
    expect(f.ledger.preparations[0].members[0].commandId).toBe(original.members[0].commandId);
  });

  it('can retry the prepared Resume if the last pre-dispatch guard fails', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    const source = await f.controller.read();
    let preparedReads = 0;
    source.assertExecution = async () => {
      if (f.ledger.preparations.length && ++preparedReads === 2)
        throw new Error('TEST project read failed before dispatch');
    };
    await expect(f.controller.submit(source)).rejects.toThrow(
      'TEST project read failed before dispatch'
    );
    expect(f.controller.hasSubmitted()).toBe(false);
    expect(
      f.invoke.mock.calls.filter(([request]) => request.operation === 'runtime.restore')
    ).toHaveLength(0);
    const original = f.ledger.preparations[0].members[0].commandId;

    expect(await f.controller.submit(source)).toMatchObject({ ready: true });
    expect(f.ledger.preparations).toHaveLength(1);
    const restores = f.invoke.mock.calls.filter(
      ([request]) => request.operation === 'runtime.restore'
    );
    expect(restores).toHaveLength(1);
    expect(restores[0][0].commandId).toBe(original);
  });

  it('retries only members proven undispatched after a later pre-dispatch read failure', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    f.configuration.launch.members.push({
      ...f.configuration.launch.members[0],
      memberId: 'TEST-second',
    });
    f.configuration.members.push({
      ...f.configuration.members[0],
      memberId: 'TEST-second',
      label: 'TEST-second',
    });
    const source = await f.controller.read();
    source.assertExecution = async () => {
      if (
        f.ledger.restorations.some(
          (row) =>
            row.memberId === 'TEST-member' &&
            row.current &&
            row.phase === 'allocated' &&
            row.custody === 'owned' &&
            row.attached
        )
      )
        throw new Error('TEST second member read failed before dispatch');
    };
    await expect(f.controller.submit(source)).rejects.toThrow(
      'TEST second member read failed before dispatch'
    );
    expect(f.controller.hasSubmitted()).toBe(true);
    expect(
      f.invoke.mock.calls.filter(([request]) => request.operation === 'runtime.restore')
    ).toHaveLength(1);
    expect(f.ledger.preparations[0].members.map((member) => member.requested)).toEqual([
      true,
      false,
    ]);

    source.assertExecution = async () => {};
    expect(await f.controller.submit(source)).toMatchObject({ ready: true });
    const restores = f.invoke.mock.calls.filter(
      ([request]) => request.operation === 'runtime.restore'
    );
    expect(restores).toHaveLength(2);
    expect(new Set(restores.map(([request]) => request.commandId)).size).toBe(2);
    expect(f.ledger.preparations).toHaveLength(1);
  });

  it('queries only after UNKNOWN dispatch, including cold reopen and untouched members', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    f.fault.restoreAck = true;
    f.configuration.launch.members.push({
      ...f.configuration.launch.members[0],
      memberId: 'TEST-second',
    });
    f.configuration.members.push({
      ...f.configuration.members[0],
      memberId: 'TEST-second',
      label: 'TEST-second',
    });
    const source = await f.controller.read();
    expect((await f.controller.submit(source)).ready).toBe(false);
    expect(f.ledger.preparations[0].members.map((member) => member.requested)).toEqual([
      true,
      false,
    ]);
    await f.controller.submit(source);
    const reopened = createHostTeamResume({
      backend: f.backend,
      teamName: f.teamName,
      current: () => true,
      getSavedRequest: f.getSavedRequest,
    });
    await reopened.submit(await reopened.read());
    expect(
      f.invoke.mock.calls.filter(([request]) => request.operation === 'runtime.restore')
    ).toHaveLength(1);
    expect(
      f.invoke.mock.calls.filter(([request]) => request.operation === 'team.launch.resume.prepare')
    ).toHaveLength(1);
  });
  it('reports a failed resume when a later member is refused and never dispatches the rest', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    f.fault.refuseMember = 'TEST-second';
    f.configuration.launch.members.push({
      ...f.configuration.launch.members[0],
      memberId: 'TEST-second',
    });
    f.configuration.members.push({
      ...f.configuration.members[0],
      memberId: 'TEST-second',
      label: 'TEST-second',
    });
    const result = await f.controller.submit(await f.controller.read());
    expect(result.ready).toBe(false);
    expect(result.failed).toBe(true);
    expect(result.memberFailure).toEqual({ member: 'TEST-second', code: 'hold' });
  });
  it('stops waiting for a restore the owner never answers and names the member', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = fixture();
    const source = await f.controller.read();
    const answer = f.invoke.getMockImplementation()!;
    f.invoke.mockImplementation((request) =>
      request.operation === 'runtime.restore' ? new Promise(() => {}) : answer(request)
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const submitted = f.controller.submit(source);
      await vi.waitFor(() =>
        expect(f.invoke.mock.calls.some(([row]) => row.operation === 'runtime.restore')).toBe(true)
      );
      await vi.advanceTimersByTimeAsync(READINESS_EPOCH_MAX_MS);
      expect(await submitted).toMatchObject({
        ready: false,
        failed: true,
        memberFailure: { member: 'TEST-worker', code: 'timeout' },
      });
    } finally {
      vi.useRealTimers();
    }
  });
  it('reads exact published member generations without selecting a checkpoint or starting effects', async () => {
    const f = fixture();
    const source = await f.controller.read();
    expect(source.members[0].label).toBe('TEST-worker');
    expect(source.members[0].availability.nativeBacking).toBe('unverified');
    expect(f.invoke.mock.calls.map(([request]) => request.operation)).toEqual([
      'team.launch.configuration.read',
      'team.launch.restorations.read',
      'runtime.checkpoints.read',
      'team.launch.read',
    ]);
    expect(f.invoke.mock.calls[2][0].payload).toEqual({
      memberId: 'TEST-member',
      expectedGeneration: 'TEST-generation',
    });
    expect(f.getSavedRequest).toHaveBeenCalledTimes(2);
  });

  it('retains explicit unavailable owner reasons without promoting native backing', async () => {
    const f = fixture();
    f.availability.status = 'unavailable';
    f.availability.reason = 'custody-unreleased';
    f.availability.checkpoints[0].status = 'unavailable';
    f.availability.checkpoints[0].reason = 'history-changed';
    const source = await f.controller.read();
    expect(source.members[0].availability).toEqual(f.availability);
  });

  it.each(['fingerprint', 'prompt', 'roster'] as const)(
    'refuses changed full saved source (%s) before dispatch',
    async (field) => {
      const f = fixture();
      const source = await f.controller.read();
      if (field === 'fingerprint') f.saved.savedSettingsFingerprint = 'c'.repeat(64);
      if (field === 'prompt') f.saved.prompt = 'TEST changed prompt';
      if (field === 'roster') f.saved.members[0].effort = 'high';
      await expect(f.controller.assertSource(source)).rejects.toThrow('Saved settings changed');
      expect(f.invoke.mock.calls.every(([request]) => request.operation.endsWith('.read'))).toBe(
        true
      );
    }
  );

  it.each(['launch', 'roster', 'generation'] as const)(
    'refuses a changed captured %s',
    async (field) => {
      const f = fixture();
      const source = await f.controller.read();
      if (field === 'launch') f.configuration.launch.launchId = 'TEST-new-launch';
      if (field === 'roster') f.configuration.launch.rosterRevision = 'TEST-new-roster';
      if (field === 'generation')
        f.configuration.launch.members[0].generation = 'TEST-new-generation';
      await expect(f.controller.assertSource(source)).rejects.toThrow(
        'Original launch or member generation changed'
      );
    }
  );

  it('refuses a mismatched member checkpoint generation', async () => {
    const f = fixture();
    f.availability.sourceGeneration = 'TEST-other-generation';
    await expect(f.controller.read()).rejects.toThrow('Saved team state changed');
  });

  it('does not cross a context switch after an awaited owner read', async () => {
    const f = fixture();
    f.getSavedRequest.mockImplementationOnce(async () => {
      f.leave();
      return f.saved;
    });
    await expect(f.controller.read()).rejects.toThrow('Team context changed');
    expect(f.invoke.mock.calls.map(([request]) => request.operation)).toEqual([
      'team.launch.configuration.read',
    ]);
  });
});
import { webcrypto } from 'node:crypto';

describe('Host Resume selected but not opened', () => {
  it.each(['original', 'other-generation'] as const)(
    'reports definitive failure only for the original selected generation (%s)',
    async (selection) => {
      vi.stubGlobal('crypto', webcrypto);
      const f = fixture();
      const invoke = f.invoke.getMockImplementation()!;
      f.invoke.mockImplementation(async (request): Promise<BackendOperationResult> => {
        const result = await invoke(request);
        if (request.operation !== 'runtime.restore') return result;
        const restored = f.ledger.restorations.at(-1)!;
        Object.assign(restored, { phase: 'unopened', custody: 'released', attached: false });
        Object.assign(f.configuration.launch, { status: 'failed', ready: 0 });
        Object.assign(f.configuration.launch.members[0], {
          status: 'failed',
          nativeReady: false,
          usable: false,
          controlAvailable: false,
          noAllocation: true,
          reason: 'no-allocation',
          ...(selection === 'other-generation' ? { generation: 'TEST-other-generation' } : {}),
        });
        return {
          ok: true,
          value: {
            memberId: restored.memberId,
            generation: restored.selectedGeneration,
            phase: 'unopened',
            sealed: false,
            custody: 'released',
            nativeReady: false,
            attached: false,
            inputs: [],
            interactions: [],
          },
        };
      });
      const source = await f.controller.read();
      const result = await f.controller.submit(source);
      expect(result).toMatchObject({
        ready: false,
        failed: selection === 'original',
        queryOnly: true,
      });
      expect(await f.controller.submit(source)).toMatchObject({
        ready: false,
        failed: selection === 'original',
        queryOnly: true,
      });
      expect(
        f.invoke.mock.calls.filter(([request]) => request.operation === 'runtime.restore')
      ).toHaveLength(1);
      expect(
        f.invoke.mock.calls.filter(
          ([request]) => request.operation === 'team.launch.resume.prepare'
        )
      ).toHaveLength(1);
      expect(
        f.invoke.mock.calls.some(
          ([request]) =>
            request.operation === 'team.launch.capture' || request.operation === 'team.launch.start'
        )
      ).toBe(false);
    }
  );
});

describe('Host Resume project execution routing', () => {
  function projectFixture(
    requestedPath = '/TEST-project-B',
    state: 'ready' | 'pending' | 'empty' = 'ready'
  ) {
    const f = fixture();
    const logical = {
      handle: { handleId: 'TEST-resume-handle' },
      label: 'TEST-logical',
      members: [],
      ownerResourceRef: 'TEST-owner',
      teamResourceRef: 'TEST-definition',
      projectContextMode: 'per_project' as const,
    };
    const children = ['A', 'B'].map((suffix) => ({
      handle: { handleId: `TEST-child-${suffix}` },
      label: `TEST-${suffix}`,
      members: [],
      ownerResourceRef: 'TEST-owner',
      teamResourceRef: `TEST-history-${suffix}`,
      projectContext: {
        logicalHandleId: logical.handle.handleId,
        projectPath: `/TEST-project-${suffix}`,
        workContextId: `TEST-work-${suffix}`,
      },
    }));
    const path = '/TEST-project-B';
    let selectedPath = requestedPath;
    vi.mocked(f.backend.getConnections).mockImplementation(async () => ({
      state: 'ready',
      bindings: [logical, ...children],
    }));
    const invoke = f.invoke.getMockImplementation()!;
    f.invoke.mockImplementation(async (request): Promise<BackendOperationResult> => {
      if (request.operation === 'team.project-context.read') {
        expect(request.handle).toEqual(logical.handle);
        expect(request.payload).toEqual({ projectPath: requestedPath });
        return {
          ok: true,
          value: {
            kind: 'team-project-context',
            histories: [],
            view:
              state === 'empty'
                ? { mode: 'per_project', state: 'empty' }
                : state === 'pending'
                  ? {
                      mode: 'per_project',
                      state: 'pending',
                      reason: 'incomplete',
                      projectPath: path,
                      runId: null,
                    }
                  : {
                      mode: 'per_project',
                      state: 'ready',
                      executionTeamName: hostTeamSelectionKey('TEST-child-B'),
                      projectPath: path,
                      workContextId: 'TEST-work-B',
                    },
          },
        };
      }
      expect(request.handle).toEqual(children[1].handle);
      return invoke(request);
    });
    const controller = createHostTeamResume({
      backend: f.backend,
      teamName: f.teamName,
      projectPath: requestedPath,
      current: () => selectedPath === requestedPath,
      getSavedRequest: f.getSavedRequest,
    });
    return {
      ...f,
      controller,
      children,
      switchProject: () => {
        selectedPath = '/TEST-project-A';
      },
    };
  }

  it('uses the verified canonical project path for an equivalent input path', async () => {
    const f = projectFixture('/TEST-project-B/');
    const source = await f.controller.read();
    expect(source.handle.handleId).toBe('TEST-child-B');
    expect(source.executionProjectPath).toBe('/TEST-project-B');
  });

  it('does not authorize Fresh Launch when project history is pending', async () => {
    const f = projectFixture('/TEST-project-B', 'pending');
    await expect(f.controller.read()).rejects.not.toBeInstanceOf(HostTeamResumeUnavailable);
    expect(f.invoke.mock.calls.every(([request]) => request.operation.endsWith('.read'))).toBe(
      true
    );
  });

  it('recognizes only explicit empty project history as unavailable for Resume', async () => {
    const f = projectFixture('/TEST-project-B', 'empty');
    await expect(f.controller.read()).rejects.toBeInstanceOf(HostTeamResumeUnavailable);
  });

  it('resumes the selected second project child while preserving the logical saved source and commands', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const f = projectFixture();
    const source = await f.controller.read();
    expect(source.handle.handleId).toBe('TEST-child-B');
    expect(source.savedRequest.teamName).toBe(f.teamName);
    expect(f.getSavedRequest).toHaveBeenCalledWith(f.teamName);
    expect(await f.controller.submit(source)).toMatchObject({ ready: true });
    expect(await f.controller.submit(source)).toMatchObject({ ready: true });
    expect(
      f.invoke.mock.calls.filter(([request]) => request.operation === 'runtime.restore')
    ).toHaveLength(1);
    expect(
      f.invoke.mock.calls.some(
        ([request]) =>
          request.operation === 'team.launch.capture' || request.operation === 'team.launch.start'
      )
    ).toBe(false);
  });

  it.each(['project', 'child'] as const)(
    'refuses a changed %s before any Resume effect',
    async (change) => {
      const f = projectFixture();
      const source = await f.controller.read();
      if (change === 'project') f.switchProject();
      else f.children[1].projectContext.workContextId = 'TEST-replaced-history';
      await expect(f.controller.submit(source)).rejects.toThrow();
      expect(f.invoke.mock.calls.every(([request]) => request.operation.endsWith('.read'))).toBe(
        true
      );
    }
  );
});
