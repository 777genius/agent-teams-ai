import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { ScheduledTaskCreationPending } from '@main/services/schedule/SmartScheduleDispatcher';
import { isTeamTaskActivelyWorked } from '@shared/utils/teamTaskState';

import { readHostScheduleState } from './readHostScheduleState';

import type {
  BackendLaunchConfigurationView,
  BackendLaunchModelPreparation,
  BackendLaunchSnapshot,
} from '../../../contracts/launch';
import type {
  BackendOperationPayloads,
  BackendOperationRequest,
  BackendRuntimeSnapshot,
  BackendTaskRecipient,
} from '../../../contracts/operations';
import type { BackendRosterConfiguration } from '../../../contracts/roster';
import type { CapturedHostProjectScheduleContext } from '../../application/captureHostProjectScheduleContext';
import type { CapturedHostScheduleTarget } from '../../application/captureHostScheduleTarget';
import type {
  ExecutionRequest,
  ScheduledTaskResult,
} from '@main/services/schedule/ScheduledTaskExecutor';
import type { SmartScheduleRuntimePort } from '@main/services/schedule/SmartScheduleDispatcher';
import type {
  CreateTaskRequest,
  MemberSpawnStatusesSnapshot,
  Schedule,
  ScheduleRun,
  TeamAgentRuntimeSnapshot,
  TeamCreateRequest,
  TeamLaunchRequest,
  TeamLaunchResponse,
  TeamTask,
} from '@shared/types';

type Value = Extract<
  Awaited<ReturnType<CapturedHostScheduleTarget['invoke']>>,
  { ok: true }
>['value'];

function safeUnopened(state: BackendRuntimeSnapshot): boolean {
  return (
    state.phase === 'unopened' && state.custody === 'owned' && !state.attached && !state.sealed
  );
}

/** One occurrence, one original owner. All effects remain in existing Team/Runtime ledgers. */
export class HostSmartScheduleRuntimeAdapter implements SmartScheduleRuntimePort {
  readonly targetKind = 'host' as const;
  private rosterRevision?: string;
  private logicalRevision?: string;
  private target: CapturedHostScheduleTarget;
  private selection: string;

  constructor(
    private readonly options: {
      target: CapturedHostScheduleTarget;
      selection: string;
      project?: CapturedHostProjectScheduleContext;
      runId?: string;
      taskFirst?: true;
      /** Original rows qualified by the existing published import, never rewritten Host runs. */
      importedHistory?: {
        target: CapturedHostScheduleTarget;
        runs: readonly ScheduleRun[];
      };
      getPreviousRuns(scheduleId: string, runId: string): Promise<ScheduleRun[]>;
      isCancelled?(): boolean;
      runOneShot?(
        request: ExecutionRequest,
        expectedRosterRevision: string,
        target: CapturedHostScheduleTarget
      ): Promise<ScheduledTaskResult>;
    }
  ) {
    this.target = options.target;
    this.selection = options.selection;
  }

  private assertTeam(team: string): void {
    if (
      team !== this.selection ||
      !this.target.isCurrent() ||
      !this.options.target.isCurrent() ||
      this.options.isCancelled?.()
    )
      throw new Error('Original scheduled team is unavailable');
  }

  private id(operation: string): string {
    if (!this.options.runId) throw new Error('No scheduled occurrence was admitted');
    return `${this.options.runId}:${operation}`;
  }

  private async call<K extends keyof BackendOperationPayloads>(
    operation: K,
    payload: BackendOperationPayloads[K],
    commandId: string = randomUUID()
  ): Promise<Value> {
    this.assertTeam(this.selection);
    const result = await this.target.invoke({ commandId, operation, payload } as Omit<
      BackendOperationRequest,
      'handle'
    >);
    if (!result.ok) throw new Error(`Scheduled ${operation} ${result.outcome} (${result.code})`);
    return result.value;
  }

  private async roster(): Promise<BackendRosterConfiguration> {
    const value = await this.call('team.roster.read', {});
    if (!value || !('removedMembers' in value)) throw new Error('Scheduled roster is unavailable');
    if (this.rosterRevision !== undefined && value.revision !== this.rosterRevision)
      throw new Error('Scheduled team settings changed during the occurrence');
    return value;
  }

  private async launch(): Promise<BackendLaunchSnapshot | null> {
    const state = await readHostScheduleState(this.target);
    if (state.first.runtimeNeverLaunched === true) return null;
    const value = await this.call('team.launch.read', {});
    if (value === null && (await this.releasedAbsence())) return null;
    if (!value || !('retryCapability' in value))
      throw new Error('Scheduled launch state is unavailable');
    return value;
  }

  /** Stop plus a saved roster change leaves no current launch; only Host proof makes it stopped. */
  private async releasedAbsence(): Promise<boolean> {
    this.assertTeam(this.selection);
    const result = await this.target.invoke({
      commandId: randomUUID(),
      operation: 'team.launch.read',
      payload: { requireReleased: true },
    });
    return result.ok && result.value === null;
  }

  private async runtime(
    memberId: string,
    expectedGeneration: string
  ): Promise<BackendRuntimeSnapshot> {
    const value = await this.call('runtime.read', { memberId, expectedGeneration });
    if (
      !value ||
      !('inputs' in value) ||
      !('attached' in value) ||
      value.generation !== expectedGeneration
    )
      throw new Error('Scheduled member generation is unavailable');
    return value;
  }

  private async logicalRoster(): Promise<BackendRosterConfiguration> {
    if (!this.options.target.isCurrent() || this.options.isCancelled?.())
      throw new Error('Original scheduled team is unavailable');
    const result = await this.options.target.invoke({
      operation: 'team.roster.read',
      commandId: randomUUID(),
      payload: {},
    });
    if (
      !this.options.target.isCurrent() ||
      !result.ok ||
      !result.value ||
      !('removedMembers' in result.value)
    )
      throw new Error('Scheduled logical definition is unavailable');
    if (this.logicalRevision !== undefined && result.value.revision !== this.logicalRevision)
      throw new Error('Scheduled logical definition changed');
    this.logicalRevision ??= result.value.revision;
    return result.value;
  }

  async getSavedRequest(team: string): Promise<TeamCreateRequest | null> {
    const logical = this.options.project && team === this.options.selection;
    if (!logical) this.assertTeam(team);
    const roster = logical ? await this.logicalRoster() : await this.roster();
    if (!roster.savedSettings) return null;
    if (!logical) this.rosterRevision ??= roster.revision;
    if (roster.members.filter((row) => row.role === 'lead').length !== 1)
      throw new Error('Scheduled team lead is unavailable');
    return {
      ...structuredClone(roster.savedSettings),
      teamName: team,
      ...(this.options.project ? { cwd: this.options.project.projectPath } : {}),
      savedSettingsFingerprint: roster.revision,
      members: roster.members
        .filter((row) => row.role !== 'lead')
        .map((row) => ({ ...structuredClone(row.settings), name: row.name })),
    };
  }

  async resolveTarget(_schedule: Pick<Schedule, 'teamName' | 'launchConfig'>) {
    if (!this.options.project) return { kind: 'native' as const };
    const resolved = await this.options.project.resolve();
    if ('refused' in resolved) return { kind: 'refused' as const, reason: resolved.refused };
    if (this.selection !== resolved.selection) this.rosterRevision = undefined;
    this.target = resolved.target;
    this.selection = resolved.selection;
    this.assertTeam(this.selection);
    return {
      kind: 'project' as const,
      executionTeamName: resolved.selection,
      projectPath: resolved.projectPath,
    };
  }

  async launchProjectTeam(
    _schedule: Schedule,
    request: TeamLaunchRequest
  ): Promise<TeamLaunchResponse> {
    if (!this.options.project) throw new Error('Original project schedule is unavailable');
    return this.launchTeam(request);
  }

  private async prepareProjectRoster() {
    const roster = await this.logicalRoster();
    const prepared = await this.options.project!.prepare(roster.revision);
    if (prepared.selection !== this.selection)
      throw new Error('Original scheduled project changed');
    this.target = prepared.target;
    this.rosterRevision = undefined;
    const child = await this.roster();
    this.rosterRevision = child.revision;
    return prepared.rosterCommandId;
  }

  async hasLaunchConfig(team: string): Promise<boolean> {
    return Boolean(await this.getSavedRequest(team));
  }
  async hasRunnableConfig(team: string): Promise<boolean> {
    return this.hasLaunchConfig(team);
  }
  async getLeadName(team: string): Promise<string | null> {
    this.assertTeam(team);
    const leads = (await this.roster()).members.filter((row) => row.role === 'lead');
    return leads.length === 1 ? leads[0].name : null;
  }

  async getRuntime(team: string): Promise<TeamAgentRuntimeSnapshot> {
    this.assertTeam(team);
    const roster = await this.roster(),
      launch = await this.launch(),
      updatedAt = new Date().toISOString();
    const members: TeamAgentRuntimeSnapshot['members'] = {};
    for (const member of roster.members) {
      const selected = launch?.members.find((row) => row.memberId === member.memberId);
      const observed = selected?.generation
        ? await this.runtime(member.memberId, selected.generation)
        : undefined;
      const alive =
        observed?.phase === 'allocated' &&
        observed.attached &&
        !observed.sealed &&
        observed.custody === 'owned';
      const ready = alive && observed.nativeReady && selected?.usable && selected.nativeReady;
      members[member.name] = {
        memberName: member.name,
        alive: Boolean(alive),
        restartable: false,
        updatedAt,
        ...(selected?.generation ? { runtimeGeneration: selected.generation } : {}),
        livenessKind: ready
          ? 'confirmed_bootstrap'
          : alive
            ? 'registered_only'
            : !observed || observed.custody === 'released' || safeUnopened(observed)
              ? 'not_found'
              : 'registered_only',
        ...((member.settings.providerId ?? roster.savedSettings?.providerId)
          ? { providerId: member.settings.providerId ?? roster.savedSettings?.providerId }
          : {}),
      };
    }
    return { teamName: team, runId: launch?.launchId ?? null, updatedAt, members };
  }

  async isTeamAlive(team: string): Promise<boolean> {
    return Object.values((await this.getRuntime(team)).members).some((row) => row.alive);
  }
  async isTeamLaunching(team: string): Promise<boolean> {
    this.assertTeam(team);
    return (
      (await this.launch())?.members.some((row) => row.status === 'pending-bootstrap') ?? false
    );
  }
  async isTeamBusy(team: string): Promise<boolean> {
    this.assertTeam(team);
    const launch = await this.launch();
    return (
      launch?.members.some((row) => row.status === 'unknown' || row.status === 'pending-human') ??
      false
    );
  }
  async getMemberStatuses(team: string): Promise<MemberSpawnStatusesSnapshot> {
    const runtime = await this.getRuntime(team);
    return {
      runId: runtime.runId,
      statuses: Object.fromEntries(
        Object.values(runtime.members).map((row) => [
          row.memberName,
          {
            updatedAt: row.updatedAt,
            status: row.alive ? 'online' : row.livenessKind === 'not_found' ? 'offline' : 'error',
            launchState:
              row.livenessKind === 'confirmed_bootstrap'
                ? 'confirmed_alive'
                : row.livenessKind === 'not_found'
                  ? 'failed_to_start'
                  : 'runtime_pending_bootstrap',
          },
        ])
      ),
    };
  }
  async hasActiveOwnedTask(team: string, owner: string): Promise<boolean> {
    this.assertTeam(team);
    return (await readHostScheduleState(this.target)).tasks.some(
      (row) => row.owner === owner && isTeamTaskActivelyWorked(row)
    );
  }
  getPreviousRuns = (scheduleId: string, runId: string) =>
    this.options.getPreviousRuns(scheduleId, runId);
  async getTask(team: string, taskId: string): Promise<TeamTask | null> {
    this.assertTeam(team);
    return (
      (await readHostScheduleState(this.target)).tasks.find((row) => row.id === taskId) ?? null
    );
  }
  async resolvePreviousTask(team: string, run: ScheduleRun): Promise<TeamTask | null> {
    this.assertTeam(team);
    if (!run.hostTarget) {
      const imported = this.options.importedHistory;
      const assertOriginal = () => {
        this.assertTeam(team);
        if (
          !imported?.target.isCurrent() ||
          !isDeepStrictEqual(imported.target.target, this.target.target) ||
          run.pendingTaskCommandId !== undefined ||
          !imported.runs.some((row) => isDeepStrictEqual(row, run))
        )
          throw new Error('Previous occurrence has no verified imported task history');
      };
      assertOriginal();
      const task = await this.getTask(team, run.linkedTaskId ?? run.id);
      assertOriginal();
      return task;
    }
    const original = this.options.target.target,
      previous = run.hostTarget;
    if (
      this.options.project &&
      run.executionTeamName !== undefined &&
      run.executionTeamName !== this.selection
    )
      throw new Error('Previous occurrence belongs to another project history');
    if (
      !previous ||
      (['kind', 'handleId', 'ownerResourceRef', 'teamResourceRef'] as const).some(
        (key) => previous[key] !== original[key]
      )
    )
      throw new Error('Previous occurrence belongs to another captured team');
    if (run.linkedTaskId) return this.getTask(team, run.linkedTaskId);
    const commandId = run.pendingTaskCommandId ?? run.id;
    const result = await this.target.invoke({
      operation: 'command.lookup',
      commandId,
      payload: {},
    });
    if (!result.ok) throw new ScheduledTaskCreationPending(commandId);
    if (result.value === null) return null;
    if (
      !('operation' in result.value) ||
      result.value.operation !== 'task.create' ||
      !('phase' in result.value)
    )
      throw new Error('Original scheduled task receipt is invalid');
    if (result.value.phase === 'rejected') return null;
    if (result.value.phase !== 'completed' || !('task' in result.value) || !result.value.task)
      throw new ScheduledTaskCreationPending(commandId);
    return this.getTask(team, result.value.task.id);
  }

  private async recipient(
    owner: string,
    expected?: { runId?: string; generation?: string }
  ): Promise<BackendTaskRecipient> {
    const roster = await this.roster(),
      launch = await this.launch();
    const member = roster.members.find((row) => row.name === owner),
      selected = launch?.members.find((row) => row.memberId === member?.memberId);
    if (
      !member ||
      !launch ||
      !selected?.generation ||
      (expected?.runId !== undefined && expected.runId !== launch.launchId) ||
      (expected?.generation !== undefined && expected.generation !== selected.generation)
    )
      throw new Error('Scheduled recipient changed before admission');
    return {
      name: owner,
      memberId: member.memberId,
      runId: launch.launchId,
      generation: selected.generation,
      ...(this.options.taskFirst ? { requireIdle: true as const } : {}),
    };
  }

  async createTask(
    team: string,
    request: CreateTaskRequest,
    expected?: { runId: string; generation?: string }
  ): Promise<TeamTask> {
    this.assertTeam(team);
    const commandId = request.command?.commandId;
    if (!commandId || commandId !== this.options.runId || !request.owner)
      throw new Error('Scheduled task identity is unavailable');
    const expectedRecipient = expected ? await this.recipient(request.owner, expected) : undefined;
    const payload: BackendOperationPayloads['task.create'] = {
      subject: request.subject,
      owner: request.owner,
      ...(request.prompt === undefined ? {} : { prompt: request.prompt }),
      ...(request.startImmediately === undefined
        ? {}
        : { startImmediately: request.startImmediately }),
      ...(request.notifyOwner === false ? { notifyOwner: false } : {}),
      ...(expectedRecipient ? { expectedRecipient } : {}),
    };
    let result;
    try {
      result = await this.target.invoke({ operation: 'task.create', commandId, payload });
    } catch {
      throw new ScheduledTaskCreationPending(commandId);
    }
    if (!result.ok) {
      if (result.outcome === 'unknown') throw new ScheduledTaskCreationPending(commandId);
      throw new Error(`Scheduled task was refused (${result.code})`);
    }
    if (
      !result.value ||
      !('operation' in result.value) ||
      result.value.operation !== 'task.create' ||
      !('phase' in result.value) ||
      result.value.phase !== 'completed' ||
      !('task' in result.value) ||
      !result.value.task
    )
      throw new ScheduledTaskCreationPending(commandId);
    const task = await this.getTask(team, result.value.task.id);
    if (!task) throw new ScheduledTaskCreationPending(commandId);
    return task;
  }

  async startTaskByUser(
    team: string,
    taskId: string,
    admission?: {
      expectedOwner: string;
      expectedRunId: string;
      expectedGeneration?: string;
      isCurrent: () => boolean;
      canStart: () => Promise<boolean>;
    }
  ) {
    this.assertTeam(team);
    if (!admission || !(await admission.canStart()))
      throw new Error('Scheduled recipient changed before start');
    const expectedRecipient = await this.recipient(admission.expectedOwner, {
      runId: admission.expectedRunId,
      generation: admission.expectedGeneration,
    });
    if (!(await admission.canStart()) || !admission.isCurrent())
      throw new Error('Scheduled recipient changed before start');
    const value = await this.call(
      'task.start',
      { taskId, notification: 'user', expectedRecipient },
      this.id(`start:${taskId}`)
    );
    if (
      !value ||
      !('operation' in value) ||
      value.operation !== 'task.start' ||
      !('phase' in value) ||
      value.phase !== 'completed'
    )
      throw new Error('Scheduled task start awaits confirmation');
    return { notifiedOwner: 'notifiedOwner' in value && value.notifiedOwner === true };
  }

  async attachMember(
    team: string,
    name: string,
    recipient?: { runId: string; generation?: string }
  ): Promise<void> {
    this.assertTeam(team);
    const expected = await this.recipient(name, recipient),
      state = await this.runtime(expected.memberId, expected.generation);
    if (!safeUnopened(state))
      throw new Error('Scheduled member cannot be attached without a manual restart');
    const opened = await this.target.invoke(
      {
        operation: 'runtime.open',
        commandId: this.id(`attach:${expected.memberId}`),
        payload: { memberId: expected.memberId, expectedGeneration: expected.generation },
      },
      {
        launchId: expected.runId,
        memberId: expected.memberId,
        expectedGeneration: expected.generation,
      }
    );
    if (!opened.ok) throw new Error(`Scheduled runtime.open ${opened.outcome} (${opened.code})`);
  }

  private async prepareLaunchModels(
    roster: BackendRosterConfiguration
  ): Promise<BackendLaunchModelPreparation | undefined> {
    if (
      roster.members.every((row) =>
        ['anthropic', 'codex'].includes(
          row.settings.providerId ?? roster.savedSettings?.providerId ?? ''
        )
      )
    )
      return undefined;
    const configurationResult = await this.options.target.invoke({
      operation: 'team.launch.model.configuration.read',
      commandId: randomUUID(),
      payload: {},
    });
    if (!configurationResult.ok) throw new Error('Scheduled model configuration is unavailable');
    const configuration = configurationResult.value;
    if (
      !configuration ||
      !('source' in configuration) ||
      !('members' in configuration) ||
      configuration.members.some((row) => !row.selected)
    )
      throw new Error('Scheduled model selection is unavailable');
    const targets = configuration.members.filter((row) => row.selected!.provider === 'opencode');
    if (!targets.length) return undefined;
    const lead = configuration.members.find((row) => row.role === 'lead')?.selected;
    if (!lead) throw new Error('Scheduled lead selection is unavailable');
    const checks = targets.map((row) => ({
      providerId: 'opencode' as const,
      model: row.selected!.model,
      ...(row.selected!.effort === undefined ? {} : { effort: row.selected!.effort }),
      targets: [
        row.role === 'lead'
          ? { kind: 'lead' as const }
          : { kind: 'member' as const, name: row.label },
      ],
    }));
    const preparationId = this.id('models');
    const result = await this.options.target.prepareModels({
      preparationId,
      cwd: this.options.project?.projectPath ?? lead.workspace,
      modelChecks: checks,
      selectedModelChecks: checks,
    });
    this.assertTeam(this.selection);
    const original = result.capturedTeamReadiness;
    if (
      !result.ready ||
      !original?.selections?.length ||
      original.preparationId !== preparationId ||
      original.launchId !== configuration.source.sourceId ||
      original.rosterRevision !== configuration.source.rosterRevision
    )
      throw new Error('Scheduled model check awaits confirmation');
    return {
      preparationId,
      selections: original.selections,
      ...(this.options.project
        ? {
            projectContext: {
              logicalHandleId: this.options.target.target.handleId,
              commandId: this.id('project'),
            },
          }
        : {}),
    };
  }

  async launchTeam(request: TeamLaunchRequest): Promise<TeamLaunchResponse> {
    this.assertTeam(request.teamName);
    const existing = await this.launch();
    if (await this.isTeamAlive(request.teamName))
      return { runId: existing!.launchId, launchStatus: 'already_running' };
    if (await this.isTeamLaunching(request.teamName))
      return { runId: existing!.launchId, launchStatus: 'already_launching' };
    if (await this.isTeamBusy(request.teamName)) throw new Error('Scheduled team launch is held');
    const roster = this.options.project ? await this.logicalRoster() : await this.roster();
    const modelPreparation = await this.prepareLaunchModels(roster);
    let rosterCommandId: string;
    if (this.options.project) rosterCommandId = await this.prepareProjectRoster();
    else {
      const replaced = await this.call(
        'team.roster.replace',
        {
          expectedRevision: roster.revision,
          members: roster.members
            .filter((row) => row.role !== 'lead')
            .map((row) => ({ ...row.settings, name: row.name })),
        },
        this.id('roster')
      );
      if (
        !replaced ||
        !('revision' in replaced) ||
        !('commandId' in replaced) ||
        replaced.commandId !== this.id('roster')
      )
        throw new Error('Scheduled roster admission awaits confirmation');
      this.rosterRevision = replaced.revision;
      rosterCommandId = this.id('roster');
    }
    const captured = await this.call(
      'team.launch.capture',
      { rosterCommandId, ...(modelPreparation ? { modelPreparation } : {}) },
      this.id('capture')
    );
    if (!captured || !('launch' in captured) || !('members' in captured))
      throw new Error('Scheduled launch capture awaits confirmation');
    const view: BackendLaunchConfigurationView = captured;
    const value = await this.call(
      'team.launch.start',
      {
        launchId: view.launch.launchId,
        rosterRevision: view.launch.rosterRevision,
        ...(modelPreparation ? { modelPreparation } : {}),
        initialPrompt: request.bootstrapOnly ? null : request.prompt?.trim() || null,
      },
      this.id('launch')
    );
    if (!value || !('retryCapability' in value))
      throw new Error('Scheduled launch awaits confirmation');
    return { runId: value.launchId, launchStatus: 'started' };
  }

  async runOneShot(request: ExecutionRequest): Promise<ScheduledTaskResult> {
    if (!this.options.runOneShot) throw new Error('Host standalone schedule owner is unavailable');
    if (this.options.project) {
      const resolved = await this.options.project.resolve();
      if ('refused' in resolved) throw new Error(resolved.refused);
      if (this.selection !== resolved.selection) this.rosterRevision = undefined;
      this.target = resolved.target;
      this.selection = resolved.selection;
      this.assertTeam(this.selection);
      if ((await this.isTeamLaunching(this.selection)) || (await this.isTeamBusy(this.selection)))
        throw new Error('Scheduled project lifecycle is busy');
      // A finite standalone run can coexist with the selected live project. Never replace its live roster.
      if (!(await this.isTeamAlive(this.selection))) await this.prepareProjectRoster();
      const repeated = await this.options.project.resolve();
      if ('refused' in repeated || repeated.selection !== this.selection)
        throw new Error('Original scheduled project changed before standalone admission');
      this.target = repeated.target;
    }
    this.assertTeam(this.selection);
    const roster = await this.roster();
    this.assertTeam(this.selection);
    return this.options.runOneShot(request, roster.revision, this.target);
  }
}
