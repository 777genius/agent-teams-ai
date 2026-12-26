import { READINESS_EPOCH_MAX_MS } from '@agent-teams/legacy-agent-host/management/readiness-epoch';
import { hostTeamSelectionKey, isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { captureHostProjectFamily, readHostProjectContext } from '@features/agent-backend/renderer';
import { createdTeamSelectionSignature } from '@shared/utils/createdTeamReadiness';

import type {
  AgentBackendApi,
  BackendCheckpointAvailabilityReason,
  BackendHandle,
  BackendLaunchConfigurationView,
  BackendLaunchRestorations,
  BackendLaunchSnapshot,
  BackendMemberCheckpoints,
  BackendResumePreparation,
  BackendResumePrepareRequest,
} from '@features/agent-backend/contracts';
import type { TeamCreateRequest } from '@shared/types';

export interface HostTeamResumeSource {
  handle: BackendHandle;
  executionProjectPath?: string;
  assertExecution?: () => Promise<void>;
  savedRequest: TeamCreateRequest;
  configuration: BackendLaunchConfigurationView;
  restorations: BackendLaunchRestorations;
  members: { memberId: string; label: string; availability: BackendMemberCheckpoints }[];
}

/** No restorable launch history exists: the ordinary launch path applies. */
export class HostTeamResumeUnavailable extends Error {}

/** The original owner definitively refused the prepared map (by this code); nothing was allocated. */
export class HostTeamResumeRefused extends Error {}

/** The first member the owner did not restore; nobody after it was requested. */
export interface HostResumeMemberFailure {
  member: string;
  /** The owner's refusal code, or `timeout` when it never answered. */
  code: string;
}

class HostAnswerTimeout extends Error {}

/** The owner starts a member within one readiness epoch; a longer silence is no longer a launch. */
async function answeredInTime<T>(answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new HostAnswerTimeout('The team service did not answer in time.')),
          READINESS_EPOCH_MAX_MS
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Owner reasons that clear once the stopping agents release their custody. */
const TRANSIENT_CHECKPOINT_REASONS: ReadonlySet<BackendCheckpointAvailabilityReason> = new Set([
  'custody-unreleased',
  'sibling-unreleased',
  'generation-conflict',
]);

/**
 * How Launch continues the saved team state. Host publishes each member's checkpoints in capture
 * order (oldest first). Only the newest one is continued: an older checkpoint is never used in its
 * place, because that would silently drop the latest turns.
 * - `resume`: every member's newest checkpoint is owner-eligible
 * - `wait`: a member is still stopping; its newest checkpoint is not settled yet
 * - `unavailable`: a member has no restorable newest checkpoint; Launch is an ordinary start
 */
export type HostCheckpointContinuation =
  | { kind: 'resume'; selections: Record<string, string> }
  | { kind: 'wait' }
  | { kind: 'unavailable' };

export function latestHostCheckpointContinuation(
  source: Pick<HostTeamResumeSource, 'members'>
): HostCheckpointContinuation {
  if (!source.members.length) return { kind: 'unavailable' };
  const selections: Record<string, string> = {};
  let unavailable = false;
  for (const { memberId, availability } of source.members) {
    const newest = availability.checkpoints.at(-1);
    const reason = newest ? newest.reason : availability.reason;
    if (newest?.status === 'owner-eligible') selections[memberId] = newest.reference;
    else if (TRANSIENT_CHECKPOINT_REASONS.has(reason)) return { kind: 'wait' };
    else unavailable = true;
  }
  return unavailable ? { kind: 'unavailable' } : { kind: 'resume', selections };
}

type ResumePreparationMember = BackendResumePreparation['members'][number];

/** The restored session ended, or the owner reports that it failed without ever opening. */
function isSettledRestoration(
  row: BackendLaunchRestorations['restorations'][number],
  launch: BackendLaunchSnapshot
): boolean {
  return (
    row.custody === 'released' &&
    !row.attached &&
    (row.phase === 'closed' ||
      launch.members.some(
        (member) =>
          member.memberId === row.memberId &&
          member.generation === row.selectedGeneration &&
          member.status === 'failed' &&
          member.noAllocation
      ))
  );
}

/** The owner closed this row because the member was stopped, not because it refused to restore. */
function isStopClosed(member: ResumePreparationMember): boolean {
  return member.refused === 'stopped';
}

function isSettledMember(
  member: ResumePreparationMember,
  rows: BackendLaunchRestorations,
  launch: BackendLaunchSnapshot
): boolean {
  return (
    Boolean(member.refused) ||
    rows.restorations.some(
      (row) =>
        row.commandId === member.commandId &&
        row.memberId === member.memberId &&
        row.reference === member.reference &&
        row.sourceGeneration === member.sourceGeneration &&
        isSettledRestoration(row, launch)
    )
  );
}

export function pendingHostResume(
  rows: BackendLaunchRestorations,
  launch: BackendLaunchSnapshot
): BackendResumePreparation | undefined {
  return rows.preparations.find((preparation) =>
    preparation.members.some((member) => !isSettledMember(member, rows, launch))
  );
}

export function hasUnresolvedHostResume(
  rows: BackendLaunchRestorations,
  launch: BackendLaunchSnapshot
): boolean {
  return (
    Boolean(pendingHostResume(rows, launch)) ||
    rows.restorations.some((row) => !isSettledRestoration(row, launch))
  );
}

/**
 * Every restored member has ended while others were never requested (the app closed, or an earlier
 * member failed). Only a Stop makes the owner release the rest, so that a new launch is admitted.
 */
export function isInterruptedHostResume(
  rows: BackendLaunchRestorations,
  launch: BackendLaunchSnapshot
): boolean {
  const members = pendingHostResume(rows, launch)?.members ?? [];
  return (
    members.some((member) => member.requested) &&
    members.every((member) => !member.requested || isSettledMember(member, rows, launch))
  );
}

async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(value))
  );
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function savedSignature(saved: TeamCreateRequest): string {
  return JSON.stringify([saved.savedSettingsFingerprint, createdTeamSelectionSignature(saved)]);
}

function launchSignature(launch: BackendLaunchSnapshot): string {
  return JSON.stringify([
    launch.launchId,
    launch.rosterRevision,
    launch.members.map((member) => [member.memberId, member.generation]),
  ]);
}

/** Reads one existing owner and its exact generations. This never captures or starts a launch. */
export function createHostTeamResume(input: {
  backend: AgentBackendApi;
  teamName: string;
  projectPath?: string;
  current: () => boolean;
  getSavedRequest: (teamName: string) => Promise<TeamCreateRequest | null>;
}) {
  const requested = new Set<string>();
  let intent: BackendResumePrepareRequest | undefined;
  function assertCurrent(): void {
    if (!input.current()) throw new Error('Team context changed. Reopen launch.');
  }
  async function saved(): Promise<TeamCreateRequest> {
    assertCurrent();
    const request = await input.getSavedRequest(input.teamName);
    assertCurrent();
    if (
      !request ||
      request.teamName !== input.teamName ||
      !/^[a-f0-9]{64}$/.test(request.savedSettingsFingerprint ?? '')
    )
      throw new Error('Saved team settings unavailable. Reopen launch.');
    return structuredClone(request);
  }
  async function readLaunch(
    handle: BackendHandle,
    launchId: string
  ): Promise<BackendLaunchSnapshot> {
    assertCurrent();
    const result = await input.backend.invoke({
      handle,
      commandId: crypto.randomUUID(),
      operation: 'team.launch.read',
      payload: { launchId },
    });
    assertCurrent();
    if (
      !result.ok ||
      !result.value ||
      !('launchId' in result.value) ||
      !('members' in result.value)
    )
      throw new Error('Original launch unavailable. Refresh its status.');
    return result.value;
  }
  async function assertSource(
    source: HostTeamResumeSource,
    restorations?: BackendLaunchRestorations
  ): Promise<void> {
    await source.assertExecution?.();
    const request = await saved();
    if (savedSignature(request) !== savedSignature(source.savedRequest))
      throw new Error('Saved settings changed. Reopen launch.');
    const launch = await readLaunch(source.handle, source.configuration.launch.launchId);
    const original = source.configuration.launch;
    if (launchSignature(launch) === launchSignature(original)) return;
    const preparation = restorations && originalPreparation(source, restorations);
    if (
      !preparation ||
      launch.launchId !== original.launchId ||
      launch.members.length !== original.members.length
    )
      throw new Error('Original launch or member generation changed. Refresh its status.');
    for (const member of original.members) {
      const current = launch.members.find((row) => row.memberId === member.memberId);
      if (!current)
        throw new Error('Original launch or member generation changed. Refresh its status.');
      if (current.generation === member.generation) continue;
      const verified = restorations.restorations.some(
        (row) =>
          row.current &&
          row.phase === 'allocated' &&
          row.custody === 'owned' &&
          row.attached &&
          row.memberId === member.memberId &&
          row.sourceGeneration === member.generation &&
          row.selectedGeneration === current.generation &&
          preparation.members.some(
            (choice) =>
              choice.requested &&
              !choice.refused &&
              choice.memberId === row.memberId &&
              choice.commandId === row.commandId &&
              choice.reference === row.reference &&
              choice.sourceGeneration === row.sourceGeneration
          )
      );
      if (!verified)
        throw new Error('Original launch or member generation changed. Refresh its status.');
    }
    if (
      launch.rosterRevision !== original.rosterRevision &&
      launch.rosterRevision !== restorations.rosterRevision
    )
      throw new Error('Original launch or member generation changed. Refresh its status.');
  }
  function originalPreparation(source: HostTeamResumeSource, rows: BackendLaunchRestorations) {
    const original = intent ?? pendingHostResume(source.restorations, source.configuration.launch);
    return (
      original &&
      rows.preparations.find(
        (preparation) =>
          preparation.resumeId === original.resumeId &&
          preparation.rosterRevision === original.rosterRevision &&
          preparation.members.length === original.members.length &&
          original.members.every((member) =>
            preparation.members.some(
              (selected) =>
                selected.memberId === member.memberId &&
                selected.commandId === member.commandId &&
                selected.reference === member.reference &&
                selected.sourceGeneration === member.sourceGeneration
            )
          )
      )
    );
  }
  async function query(source: HostTeamResumeSource): Promise<BackendLaunchRestorations> {
    await source.assertExecution?.();
    assertCurrent();
    const result = await input.backend.invoke({
      handle: source.handle,
      commandId: crypto.randomUUID(),
      operation: 'team.launch.restorations.read',
      payload: { launchId: source.configuration.launch.launchId },
    });
    assertCurrent();
    if (
      !result.ok ||
      !result.value ||
      !('restorations' in result.value) ||
      result.value.launchId !== source.configuration.launch.launchId ||
      (result.value.rosterRevision !== source.configuration.launch.rosterRevision &&
        !originalPreparation(source, result.value))
    )
      throw new Error('Saved team state status unavailable. No new launch was submitted.');
    return result.value;
  }
  async function progress(
    source: HostTeamResumeSource,
    restorations: BackendLaunchRestorations,
    halted = false
  ) {
    const launch = await readLaunch(source.handle, source.configuration.launch.launchId);
    const preparation = originalPreparation(source, restorations);
    const ready = Boolean(
      preparation &&
      preparation.members.length === source.members.length &&
      source.members.every((member) =>
        restorations.restorations.some(
          (row) =>
            row.memberId === member.memberId &&
            preparation.members.some(
              (choice) =>
                choice.requested &&
                !choice.refused &&
                choice.memberId === row.memberId &&
                choice.commandId === row.commandId &&
                choice.reference === row.reference &&
                choice.sourceGeneration === row.sourceGeneration
            ) &&
            row.current &&
            row.phase === 'allocated' &&
            row.custody === 'owned' &&
            row.attached &&
            launch.members.some(
              (selected) =>
                selected.memberId === row.memberId &&
                selected.generation === row.selectedGeneration &&
                selected.nativeReady &&
                selected.usable
            )
        )
      )
    );
    // A teammate whose restore was never dispatched keeps the whole resume from finishing.
    const failed =
      halted ||
      Boolean(
        preparation &&
        source.members.some((member) =>
          restorations.restorations.some(
            (row) =>
              row.memberId === member.memberId &&
              row.current &&
              preparation.members.some(
                (choice) =>
                  choice.requested &&
                  !choice.refused &&
                  choice.memberId === row.memberId &&
                  choice.commandId === row.commandId &&
                  choice.reference === row.reference &&
                  choice.sourceGeneration === row.sourceGeneration
              ) &&
              launch.members.some(
                (selected) =>
                  selected.memberId === row.memberId &&
                  selected.generation === row.selectedGeneration &&
                  selected.status === 'failed'
              )
          )
        )
      );
    // The owner confirmed at least one requested restoration as live: the launch was accepted.
    const accepted = Boolean(
      preparation &&
      restorations.restorations.some(
        (row) =>
          row.current &&
          row.phase === 'allocated' &&
          row.custody === 'owned' &&
          row.attached &&
          preparation.members.some(
            (choice) =>
              choice.requested &&
              !choice.refused &&
              choice.memberId === row.memberId &&
              choice.commandId === row.commandId &&
              choice.reference === row.reference &&
              choice.sourceGeneration === row.sourceGeneration
          )
      )
    );
    return { restorations, ready, failed, accepted, queryOnly: true as const };
  }
  async function read(): Promise<HostTeamResumeSource> {
    assertCurrent();
    if (!isHostTeamSelectionKey(input.teamName))
      throw new Error('Resume is available only for this Host team.');
    const connections = await input.backend.getConnections();
    assertCurrent();
    const binding = connections.bindings.find(
      (candidate) => hostTeamSelectionKey(candidate.handle.handleId) === input.teamName
    );
    if (connections.state !== 'ready' || !binding) throw new Error('Team backend unavailable.');
    let execution = binding;
    let assertExecution: (() => Promise<void>) | undefined;
    if (binding.projectContextMode === 'per_project' && !binding.projectContext) {
      const projectPath = input.projectPath?.trim();
      if (!projectPath) throw new Error('Select a project before launching.');
      const family = captureHostProjectFamily(connections, input.teamName);
      const { view } = await readHostProjectContext(
        input.backend,
        binding,
        input.current,
        projectPath
      );
      assertCurrent();
      if (view.mode === 'per_project' && view.state === 'empty')
        throw new HostTeamResumeUnavailable('No launch history exists in this project.');
      if (view.mode !== 'per_project' || view.state !== 'ready')
        throw new Error('Original project history unavailable. Refresh its status.');
      const child = family.children.find(
        (candidate) => hostTeamSelectionKey(candidate.handle.handleId) === view.executionTeamName
      );
      if (
        !child ||
        child.projectContext?.projectPath !== view.projectPath ||
        child.projectContext.workContextId !== view.workContextId
      )
        throw new Error('Original project history unavailable. Refresh its status.');
      execution = child;
      assertExecution = async () => {
        assertCurrent();
        family.assertSame(await input.backend.getConnections());
        assertCurrent();
        const { view: current } = await readHostProjectContext(
          input.backend,
          binding,
          input.current,
          projectPath
        );
        assertCurrent();
        if (JSON.stringify(current) !== JSON.stringify(view))
          throw new Error('Original project history changed. Reopen launch.');
      };
      await assertExecution();
    }
    const handle = { ...execution.handle };
    const result = await input.backend.invoke({
      handle,
      commandId: crypto.randomUUID(),
      operation: 'team.launch.configuration.read',
      payload: {},
    });
    assertCurrent();
    if (result.ok && result.value === null)
      throw new HostTeamResumeUnavailable('No original launch checkpoint exists.');
    if (!result.ok || !result.value || !('launch' in result.value) || !('members' in result.value))
      throw new Error('Original launch settings unavailable. Reopen launch.');
    const configuration = result.value;
    const request = await saved();
    const members: HostTeamResumeSource['members'] = [];
    const source: HostTeamResumeSource = {
      handle,
      ...(execution.projectContext
        ? { executionProjectPath: execution.projectContext.projectPath }
        : {}),
      ...(assertExecution ? { assertExecution } : {}),
      savedRequest: request,
      configuration,
      members,
      restorations: {
        launchId: configuration.launch.launchId,
        rosterRevision: configuration.launch.rosterRevision,
        preparations: [],
        restorations: [],
      },
    };
    source.restorations = await query(source);
    for (const member of configuration.launch.members) {
      if (member.status === 'skipped') continue;
      if (!member.generation) {
        if (!hasUnresolvedHostResume(source.restorations, configuration.launch))
          throw new HostTeamResumeUnavailable('No started agent checkpoint exists.');
        throw new Error('Saved team state status unavailable. Reopen launch to check it.');
      }
      assertCurrent();
      const response = await input.backend.invoke({
        handle,
        commandId: crypto.randomUUID(),
        operation: 'runtime.checkpoints.read',
        payload: { memberId: member.memberId, expectedGeneration: member.generation },
      });
      assertCurrent();
      if (
        !response.ok ||
        !response.value ||
        !('checkpoints' in response.value) ||
        response.value.memberId !== member.memberId ||
        response.value.sourceGeneration !== member.generation
      )
        throw new Error('Saved team state changed. Reopen launch.');
      members.push({
        memberId: member.memberId,
        label:
          configuration.members.find((entry) => entry.memberId === member.memberId)?.label ??
          member.memberId,
        availability: response.value,
      });
    }
    if (!members.length) throw new Error('No saved team state is available.');
    // The initial query is the original owner's restoration ledger. Pass it through so
    // a later read can validate already-restored generations against their exact receipt.
    await assertSource(source, source.restorations);
    return source;
  }
  /**
   * Continues the prepared map if one exists, otherwise each member's latest checkpoint.
   * `onDispatch` runs before the first restore: from there the owner reports the launch itself.
   */
  async function submit(
    source: HostTeamResumeSource,
    onDispatch?: () => void
  ): Promise<Awaited<ReturnType<typeof progress>> & { memberFailure?: HostResumeMemberFailure }> {
    const observed = await query(source);
    const { launch } = source.configuration;
    const pending = pendingHostResume(observed, launch);
    // A map a Stop closed (any row) is never continued: the click prepares anew.
    if (
      intent &&
      observed.preparations.some(
        (row) =>
          row.resumeId === intent!.resumeId && row.members.some((member) => isStopClosed(member))
      )
    )
      intent = undefined;
    // A requested command alone is not an acknowledged restore. Keep its whole
    // prepared map query-only until the original owner positively observes it.
    if (
      pending?.members.some(
        (member) =>
          member.requested &&
          !member.refused &&
          !observed.restorations.some(
            (row) =>
              row.current &&
              row.phase === 'allocated' &&
              row.custody === 'owned' &&
              row.attached &&
              row.memberId === member.memberId &&
              row.commandId === member.commandId &&
              row.reference === member.reference &&
              row.sourceGeneration === member.sourceGeneration
          )
      )
    )
      return progress(source, observed);
    if (pending && pending.members.every((member) => member.requested || member.refused))
      return progress(source, observed);
    if (!pending && hasUnresolvedHostResume(observed, launch)) return progress(source, observed);
    await assertSource(source, observed);
    const continuation = latestHostCheckpointContinuation(source);
    const selections = pending
      ? Object.fromEntries(pending.members.map((member) => [member.memberId, member.reference]))
      : continuation.kind === 'resume'
        ? continuation.selections
        : {};
    if (pending) {
      intent = {
        launchId: source.configuration.launch.launchId,
        rosterRevision: pending.rosterRevision,
        resumeId: pending.resumeId,
        members: pending.members.map(
          ({ requested: _requested, refused: _refused, ...choice }) => choice
        ),
      };
    } else if (!intent) {
      const choices = source.members.map((member) => {
        const reference = selections[member.memberId];
        if (
          member.availability.status !== 'owner-eligible' ||
          !member.availability.checkpoints.some(
            (checkpoint) =>
              checkpoint.reference === reference && checkpoint.status === 'owner-eligible'
          )
        )
          throw new Error('Saved team state is unavailable. Reopen launch.');
        return {
          memberId: member.memberId,
          sourceGeneration: member.availability.sourceGeneration,
          reference,
        };
      });
      const attempt = observed.preparations.filter((row) => row.members.some(isStopClosed)).length;
      const resumeId = `resume-${await digest([
        source.handle.handleId,
        source.configuration.launch.launchId,
        source.configuration.launch.rosterRevision,
        savedSignature(source.savedRequest),
        // A Stop closes a map, so the next click prepares a fresh one; any other refusal keeps its id.
        ...(attempt ? [attempt] : []),
        choices,
      ])}`;
      // The owner already refused exactly this map; preparing it again could only repeat that.
      if (observed.preparations.some((preparation) => preparation.resumeId === resumeId))
        throw new HostTeamResumeRefused('refused');
      const members = [];
      for (const choice of choices)
        members.push({ ...choice, commandId: `restore-${await digest([resumeId, choice])}` });
      intent = {
        launchId: source.configuration.launch.launchId,
        rosterRevision: source.configuration.launch.rosterRevision,
        resumeId,
        members,
      };
    }
    const captured = intent;
    if (
      captured.members.length !== source.members.length ||
      captured.members.some(
        (choice) =>
          selections[choice.memberId] !== choice.reference ||
          !source.members.some(
            (member) =>
              member.memberId === choice.memberId &&
              member.availability.sourceGeneration === choice.sourceGeneration
          )
      )
    )
      throw new Error('Saved team state changed. Reopen launch.');
    await assertSource(source, observed);
    let preparation: BackendResumePreparation;
    try {
      assertCurrent();
      const result = await answeredInTime(
        input.backend.invoke({
          handle: source.handle,
          commandId: captured.resumeId,
          operation: 'team.launch.resume.prepare',
          payload: captured,
        })
      );
      assertCurrent();
      if (!result.ok) {
        if (result.outcome === 'unknown') return progress(source, await query(source));
        throw new HostTeamResumeRefused(result.code);
      }
      if (
        !result.value ||
        !('resumeId' in result.value) ||
        result.value.resumeId !== captured.resumeId ||
        result.value.rosterRevision !== captured.rosterRevision ||
        JSON.stringify(
          result.value.members.map(
            ({ requested: _requested, refused: _refused, ...choice }) => choice
          )
        ) !== JSON.stringify(captured.members)
      )
        throw new Error(
          'Saved team state restore is unverified. Launch again to check its status.'
        );
      preparation = result.value;
    } catch (error) {
      assertCurrent();
      // A prepare may be replayed with this immutable map; it cannot allocate.
      // The original member commands are never regenerated after a lost ACK.
      if (error instanceof HostTeamResumeRefused) throw error;
      return progress(source, await query(source));
    }
    await assertSource(source, observed);
    let memberFailure: HostResumeMemberFailure | undefined;
    for (const member of captured.members) {
      const preparedMember = preparation.members.find((row) => row.memberId === member.memberId);
      if (!preparedMember)
        throw new Error('A teammate saved state is unavailable. Launch again to check its status.');
      if (preparedMember.requested || preparedMember.refused) continue;
      await source.assertExecution?.();
      assertCurrent();
      if (!requested.size) onDispatch?.();
      requested.add(member.memberId);
      const failedWith = (code: string): HostResumeMemberFailure => ({
        member: source.members.find((row) => row.memberId === member.memberId)!.label,
        code,
      });
      try {
        const result = await answeredInTime(
          input.backend.invoke({
            handle: source.handle,
            commandId: member.commandId,
            operation: 'runtime.restore',
            payload: {
              memberId: member.memberId,
              reference: member.reference,
              expectedGeneration: member.sourceGeneration,
              resumeId: captured.resumeId,
            },
          })
        );
        assertCurrent();
        if (
          !result.ok ||
          !result.value ||
          !('generation' in result.value) ||
          result.value.memberId !== member.memberId ||
          result.value.generation === member.sourceGeneration
        ) {
          // An UNKNOWN outcome may still be starting; only a definite refusal halts the resume.
          if (result.ok) memberFailure = failedWith('invalid-result');
          else if (result.outcome !== 'unknown') memberFailure = failedWith(result.code);
          break;
        }
      } catch (error) {
        if (error instanceof HostAnswerTimeout) memberFailure = failedWith('timeout');
        // Partial or UNKNOWN dispatch freezes the whole prepared map. Missing
        // members remain visible through owner reads and are never dispatched here again.
        break;
      }
    }
    if (!memberFailure) return progress(source, await query(source));
    try {
      const settled = await answeredInTime(
        query(source).then((rows) => progress(source, rows, true))
      );
      return { ...settled, memberFailure };
    } catch {
      assertCurrent();
      // The reason is known even when the owner's status is not.
      return {
        restorations: observed,
        ready: false,
        failed: true,
        accepted: false,
        queryOnly: true as const,
        memberFailure,
      };
    }
  }
  return {
    read,
    assertSource,
    query,
    submit,
    hasSubmitted: () => requested.size > 0,
    hasIntent: () => Boolean(intent),
  };
}
