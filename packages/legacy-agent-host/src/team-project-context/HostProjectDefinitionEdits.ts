import { TeamOwnerError } from '../team/contracts.js';
import { digest, effectId } from '../team/identity.js';
import { assertTeamExecutionAllowed } from '../team/teamLifecycleAdmission.js';
import { replaceRosterPayloadSchema } from '../team/rosterSchema.js';
import { parseLiveRosterResponse } from '../team/liveRosterMembership.js';
import { assertProjectLifecycleIdle } from './projectLifecyclePlan.js';
import { assertProjectReviewFlowIdle } from './HostProjectReviewFlow.js';
import { activeProjectDefinitionPlan, readProjectDefinitionPlan, writeProjectDefinitionPlan,
  projectDefinitionFingerprint } from './projectDefinitionPlan.js';
import { projectDefinitionSettings } from './projectLaunchSettings.js';
import { isAuthoredRosterChange } from '../team/authoredRosterChanges.js';
import type { TeamSavedSettings } from '../team/rosterContracts.js';
import type { ProjectDefinitionPlan } from './projectDefinitionPlan.js';
import type { HostProjectTarget } from './HostTeamProjectContexts.js';
import type { LiveRosterOperation } from '../composition/executeLiveRosterMembership.js';
import type { LiveRosterCaptureView, LiveRosterResponse } from '../team/liveRosterMembership.js';
import type { HostedTeam } from '../composition/MemberEntry.js';
import type { TeamRegistry } from '../team-registry/TeamRegistry.js';
import type { TeamStore } from '../team/ports.js';
import type { OwnerState } from '../team/ownerState.js';

export type LiveMembershipAdmission = 'admit' | 'stop-required' | 'hold' | 'lead-busy';
const held = (): LiveRosterResponse => ({ ok: false, code: 'hold', outcome: 'unknown' });
/** Definition fanout is a continuation of one original Team CAS; no cold replay can issue another child effect. */
export class HostProjectDefinitionEdits {
  private readonly running = new Set<string>();
  private readonly warm = new Map<string, number>();
  constructor(private readonly options: {
    principalId: string; registry(): Pick<TeamRegistry, 'list'> | undefined;
    teams: ReadonlyMap<string, HostedTeam>; stores: ReadonlyMap<string, TeamStore>;
    assertCurrent(): void; assertNotLaunching(target: HostProjectTarget): void; assertStopped(team: HostedTeam): void;
    executeLive(input: LiveRosterOperation): Promise<unknown>;
    /** What a running copy does with this add, remove or new lead model; reads only. */
    liveMembershipAdmission(teamId: string, commandId: string, payload: unknown, remainingMs: number): LiveMembershipAdmission;
  }) {}

  private current(team: HostedTeam, control = false) {
    this.options.assertCurrent();
    if (this.options.teams.get(team.definition.binding.teamId) !== team) throw new TeamOwnerError('forbidden');
    const store = this.options.stores.get(team.definition.binding.teamId);
    if (!store) throw new TeamOwnerError('hold');
    return team.owner.withLaunchAuthority(this.options.principalId, control ? 'control' : 'read', authorityRevision => {
      const roster = team.connection.readRoster(), state = store.read<OwnerState>('state.json');
      if (!state) throw new TeamOwnerError('hold');
      if (control) {
        assertTeamExecutionAllowed(state, store); assertProjectLifecycleIdle(store); assertProjectReviewFlowIdle(store);
      }
      return { roster, store, authorityRevision };
    });
  }

  private describe(target: HostProjectTarget, mutation = true) {
    const current = this.current(target.team);
    const catalog = this.options.registry()?.list(target.team.definition.scope.projectId);
    const row = catalog?.teams.find(row => row.teamId === target.team.definition.binding.teamId);
    if (catalog?.held.some(row => row.record.teamId === target.team.definition.binding.teamId)) throw new TeamOwnerError('hold');
    if (row && (row.binding.handleId !== target.handleId || digest(row.binding.scope) !== digest(target.team.definition.scope))) throw new TeamOwnerError('forbidden');
    if (row?.projectContext) {
      if (mutation) throw new TeamOwnerError('forbidden');
      return undefined;
    }
    if (current.roster.savedSettings?.projectContextMode !== 'per_project') return undefined;
    if (!row || !catalog) throw new TeamOwnerError('hold');
    const children = [...catalog.teams.map(record => ({ phase: 'published' as const, record })), ...catalog.held]
      .filter(row => row.record.projectContext?.logicalTeamId === target.team.definition.binding.teamId);
    for (const child of children) if (child.record.projectContext!.logicalHandleId !== target.handleId ||
        child.record.contextId !== row.contextId || child.phase !== 'published') throw new TeamOwnerError('hold');
    return { ...current, children };
  }

  /** A running copy publishes authored text in place; changed member settings would need its restart. */
  private requiresLiveRestart(child: HostedTeam, roster: ReturnType<HostedTeam['connection']['readRoster']>,
    input: ProjectDefinitionPlan['payload'], savedSettings: TeamSavedSettings,
    live: { commandId: string; payload: unknown; remainingMs: number }): 'none' | Exclude<LiveMembershipAdmission, 'admit'> {
    const kept = roster.members.filter(row => row.role === 'lead' || input.members.some(next => next.name === row.name))
      .map(row => ({ memberId: row.memberId, name: row.name, role: row.role, settings: row.settings }));
    const next = kept.map(row => {
      if (row.role === 'lead') return row;
      const { name: _name, ...settings } = input.members.find(value => value.name === row.name)!;
      return { ...row, settings };
    });
    // An added or removed teammate is never an authored text change: a running copy cannot take it in place.
    const present = new Set(roster.members.filter(row => row.role !== 'lead').map(row => row.name));
    const membershipChanged = input.members.length !== present.size || input.members.some(next => !present.has(next.name));
    if (!input.memberSettingsRelaunch && !membershipChanged && isAuthoredRosterChange(kept, next, roster.savedSettings, savedSettings)) return 'none';
    try { this.options.assertStopped(child); return 'none'; } catch {
      // A running copy keeps the change only when it takes it in place; that is read before any write.
      try { this.options.assertCurrent(); } catch { return 'hold'; } // A closing Host is a wait, not a reason to stop.
      // A settings change is taken in place only through the restart of the one member it names.
      const relaunch = input.memberSettingsRelaunch !== undefined;
      if (membershipChanged ? relaunch : !relaunch) return 'stop-required';
      const admission = this.options.liveMembershipAdmission(
        child.definition.binding.teamId, live.commandId, live.payload, live.remainingMs);
      return admission === 'admit' ? 'none' : admission;
    }
  }

  /** The caller's intent must be current against the saved definition before any copy is rewritten from it. */
  private assertFreshIntent(roster: ReturnType<HostedTeam['connection']['readRoster']>,
    intent: ProjectDefinitionPlan['payload']['memberSettingsRelaunch']): void {
    if (!intent) return;
    const target = intent.targetKind === 'lead' ? roster.members.find(row => row.role === 'lead')
      : roster.members.find(row => row.role !== 'lead' && row.name === intent.memberName);
    if (intent.expectedTeamSettingsFingerprint !== roster.revision || !target ||
        intent.expectedFingerprint !== target.settingsFingerprint ||
        intent.baseline.length !== roster.members.length ||
        roster.members.some(row => intent.baseline.find(item => item.memberName === row.name)?.expectedFingerprint !== row.settingsFingerprint))
      throw new TeamOwnerError('conflict');
  }

  /** The same member edit against the running copy's own revision; a stopped copy only saves its settings. */
  private leadRestart(child: HostedTeam, roster: ReturnType<HostedTeam['connection']['readRoster']>,
    intent: ProjectDefinitionPlan['payload']['memberSettingsRelaunch']): Pick<ProjectDefinitionPlan['payload'], 'memberSettingsRelaunch'> {
    if (!intent) return {};
    try { this.options.assertStopped(child); return {}; } catch { /* The copy is running. */ }
    // The lead is addressed by its role: its name is the copy's own, not the saved definition's.
    const target = intent.targetKind === 'lead' ? roster.members.find(row => row.role === 'lead')
      : roster.members.find(row => row.role !== 'lead' && row.name === intent.memberName);
    if (!target) throw new TeamOwnerError('conflict'); // Nothing is written for a member the copy lacks.
    return { memberSettingsRelaunch: { ...intent, memberName: target.name, expectedFingerprint: target.settingsFingerprint!,
      expectedTeamSettingsFingerprint: roster.revision,
      baseline: roster.members.map(row => ({ memberName: row.name, expectedFingerprint: row.settingsFingerprint! })) } };
  }

  private child(target: HostProjectTarget, plan: ProjectDefinitionPlan, captured: ProjectDefinitionPlan['children'][number]) {
    const root = this.current(target.team, true);
    if (root.authorityRevision !== plan.authorityRevision || plan.principalId !== this.options.principalId ||
        plan.logicalHandleId !== target.handleId || plan.logicalScopeDigest !== digest(target.team.definition.scope)) throw new TeamOwnerError('forbidden');
    const rows = this.options.registry()?.list(target.team.definition.scope.projectId);
    const record = rows?.teams.find(row => row.teamId === captured.record.teamId);
    if (!record || digest(record) !== digest(captured.record)) throw new TeamOwnerError('hold');
    const team = this.options.teams.get(record.teamId);
    if (!team || record.projectContext?.logicalHandleId !== target.handleId ||
        record.projectContext.logicalTeamId !== target.team.definition.binding.teamId ||
        digest(record.binding.scope) !== digest(team.definition.scope) || team.definition.binding.backendId !== target.team.definition.binding.backendId)
      throw new TeamOwnerError('forbidden');
    if (this.current(team, true).authorityRevision !== captured.authorityRevision) throw new TeamOwnerError('forbidden');
    return team;
  }

  private validateOriginal(target: HostProjectTarget, plan: ProjectDefinitionPlan, input: LiveRosterOperation): void {
    const expected = replaceRosterPayloadSchema.parse(input.method === 'team.roster.lookup'
      ? (input.payload as { expected: unknown }).expected : input.payload);
    if (plan.commandId !== input.commandId || plan.logicalHandleId !== target.handleId ||
        plan.logicalScopeDigest !== digest(target.team.definition.scope) || plan.principalId !== this.options.principalId ||
        digest(plan.payload) !== digest(expected)) throw new TeamOwnerError('conflict');
    if (this.current(target.team, input.method !== 'team.roster.lookup').authorityRevision !== plan.authorityRevision) throw new TeamOwnerError('forbidden');
  }

  async execute(target: HostProjectTarget, input: LiveRosterOperation): Promise<LiveRosterResponse | undefined> {
    const source = this.describe(target, input.method !== 'team.roster.lookup');
    if (!source) return undefined;
    const original = replaceRosterPayloadSchema.parse(input.method === 'team.roster.lookup'
      ? (input.payload as { expected: unknown }).expected : input.payload);
    let plan = readProjectDefinitionPlan(source.store, input.commandId);
    if (!plan) {
      if (input.conversation.phase !== 'capture') return held();
      const remainingMs = input.conversation.remainingMs;
      this.options.assertNotLaunching(target);
      if (activeProjectDefinitionPlan(source.store) || source.roster.revision !== original.expectedRevision) throw new TeamOwnerError('conflict');
      if (original.savedSettings && original.savedSettings.projectContextMode !== 'per_project') throw new TeamOwnerError('invalid');
      this.assertFreshIntent(source.roster, original.memberSettingsRelaunch);
      let restart: ReturnType<HostProjectDefinitionEdits['requiresLiveRestart']> = 'none';
      const children = source.children.map(row => {
        const child = this.options.teams.get(row.record.teamId);
        if (!child || digest(child.definition.scope) !== digest(row.record.binding.scope)) throw new TeamOwnerError('hold');
        const current = this.current(child, true);
        const savedSettings = projectDefinitionSettings(original.savedSettings ?? source.roster.savedSettings,
          current.roster.savedSettings, row.record.projectContext!.projectPath);
        const commandId = effectId('project-definition-child', target.team.definition.binding.teamId, input.commandId, row.record.teamId);
        const payload = { expectedRevision: current.roster.revision, members: original.members, savedSettings,
          ...this.leadRestart(child, current.roster, original.memberSettingsRelaunch) };
        const refused = this.requiresLiveRestart(child, current.roster, original, savedSettings,
          { commandId, payload, remainingMs });
        if (restart !== 'stop-required') restart = refused === 'none' ? restart : refused;
        return { record: structuredClone(row.record), authorityRevision: current.authorityRevision, commandId, payload };
      });
      // One running copy changes its lead and then the definition follows; two could end on different settings.
      if (children.filter(row => row.payload.memberSettingsRelaunch).length > 1) restart = 'stop-required';
      // Nothing is written yet: the definition must not outrun a running copy that needs a restart.
      if (restart !== 'none') return parseLiveRosterResponse({ ok: false, code: restart, outcome: 'rejected' });
      const intent = { schemaVersion: 1 as const, commandId: input.commandId, principalId: this.options.principalId,
        logicalHandleId: target.handleId, logicalScopeDigest: digest(target.team.definition.scope),
        authorityRevision: this.current(target.team, true).authorityRevision, payload: original, children,
        issued: [], completed: [], phase: 'prepared' as const };
      plan = { ...intent, fingerprint: projectDefinitionFingerprint(intent) };
      writeProjectDefinitionPlan(source.store, plan);
      this.warm.set(input.commandId, Date.now() + input.conversation.remainingMs);
    }
    this.validateOriginal(target, plan, input);
    const refusedLead = (captured: ProjectDefinitionPlan['children'][number], response: LiveRosterResponse) => {
      if (!captured.payload.memberSettingsRelaunch || response.ok || response.outcome !== 'rejected') return undefined;
      // The running copy kept its settings and nothing else was written: the definition stays as it was.
      if (plan!.phase === 'prepared') {
        plan!.phase = 'abandoned'; writeProjectDefinitionPlan(source.store, plan!); this.warm.delete(plan!.commandId);
      }
      return response;
    };
    if (plan.phase === 'abandoned') return held();
    const logicalReceipt = target.team.connection.lookupRoster(plan.commandId, plan.payload);
    if (plan.phase === 'completed') {
      if (!logicalReceipt) throw new TeamOwnerError('hold');
      return { ok: true, value: logicalReceipt };
    }
    const envelope = (captured: ProjectDefinitionPlan['children'][number], capture: LiveRosterCaptureView) => ({
      logicalCommandId: plan!.commandId, logicalHandleId: target.handleId,
      logicalTeamId: target.team.definition.binding.teamId,
      logicalExpectedRevision: plan!.payload.expectedRevision,
      logicalRequestDigest: digest({ commandId: plan!.commandId, payload: plan!.payload }),
      selectionDigest: digest({ handleId: captured.record.binding.handleId,
        scope: captured.record.binding.scope, payload: captured.payload, liveRosterCapture: capture }),
    });
    const terminal = () => {
      const capture = plan!.rejectedCapture;
      const child = plan!.children.find(value => value.commandId === capture?.commandId);
      if (!capture || !child || input.conversation.phase === 'settle' &&
          input.conversation.captureDigest !== capture.captureDigest) return held();
      this.child(target, plan!, child);
      return parseLiveRosterResponse({ ok: false, code: 'hold', outcome: 'rejected',
        uncontinuedCapture: capture, projectDefinition: envelope(child, capture) });
    };
    const rejectedResponse = (captured: ProjectDefinitionPlan['children'][number], response: LiveRosterResponse) => {
      if (response.ok || response.outcome !== 'rejected' || !response.uncontinuedCapture) return undefined;
      const capture = response.uncontinuedCapture;
      if (capture.commandId !== captured.commandId || capture.teamId !== captured.record.teamId ||
          capture.expectedRevision !== captured.payload.expectedRevision ||
          capture.requestDigest !== digest({ commandId: captured.commandId, payload: captured.payload }) ||
          plan!.issued.some(id => id !== captured.commandId && !plan!.completed.includes(id)))
        return held();
      plan!.phase = 'rejected'; plan!.rejectedCapture = capture;
      writeProjectDefinitionPlan(source.store, plan!); this.warm.delete(plan!.commandId);
      return terminal();
    };
    if (plan.phase === 'rejected') return terminal();
    if (input.conversation.phase === 'read' || input.conversation.phase === 'settle') {
      if (this.running.has(plan.commandId)) return held();
      for (const captured of plan.children) if (plan.issued.includes(captured.commandId) &&
          !plan.completed.includes(captured.commandId)) {
        this.child(target, plan, captured);
        const response = parseLiveRosterResponse(await this.options.executeLive({
          ...input, teamId: captured.record.teamId, commandId: captured.commandId,
          binding: { ...input.binding, handleId: captured.record.binding.handleId, scope: captured.record.binding.scope },
          payload: { expected: captured.payload }, conversation: input.conversation,
        }));
        this.child(target, plan, captured);
        const rejected = rejectedResponse(captured, response) ?? refusedLead(captured, response);
        if (rejected) return rejected;
        if (response.ok && 'liveRosterCapture' in response)
          return { ...response, projectDefinition: envelope(captured, response.liveRosterCapture) };
      }
      return held();
    }
    if (this.running.has(plan.commandId)) return held();
    this.running.add(plan.commandId);
    try {
      let rootReceipt = logicalReceipt;
      const publishRoot = () => {
        rootReceipt ??= target.team.connection.replaceRoster({ commandId: plan!.commandId, ...plan!.payload });
        if (this.current(target.team).roster.revision !== rootReceipt.revision) throw new TeamOwnerError('conflict');
        return rootReceipt;
      };
      // A running lead may refuse its new settings, so its copy goes before the definition and every other copy.
      const running = plan.children.filter(row => row.payload.memberSettingsRelaunch);
      for (const captured of [...running, ...plan.children.filter(row => !running.includes(row))]) {
        if (!running.includes(captured)) publishRoot();
        const child = this.child(target, plan, captured);
        if (plan.completed.includes(captured.commandId)) {
          if (!child.connection.lookupRoster(captured.commandId, captured.payload)) throw new TeamOwnerError('hold');
          continue;
        }
        const wasIssued = plan.issued.includes(captured.commandId);
        const cutoff = this.warm.get(plan.commandId);
        if (!wasIssued && (cutoff === undefined || Date.now() >= cutoff)) return held();
        if (wasIssued && input.conversation.phase === 'capture') {
          const known = child.connection.lookupRoster(captured.commandId, captured.payload);
          if (!known) return held();
          plan.completed.push(captured.commandId); writeProjectDefinitionPlan(source.store, plan); continue;
        }
        if (!wasIssued) { plan.issued.push(captured.commandId); writeProjectDefinitionPlan(source.store, plan); }
        const { localModelReadinessOrigin, ...request } = input;
        const childInput: LiveRosterOperation = { ...request, teamId: captured.record.teamId, commandId: captured.commandId,
          binding: { ...input.binding, handleId: captured.record.binding.handleId, scope: captured.record.binding.scope },
          payload: captured.payload,
          conversation: wasIssued ? input.conversation : { phase: 'capture', remainingMs: Math.max(1, Math.min(input.conversation.remainingMs, cutoff! - Date.now())) },
          ...(wasIssued && localModelReadinessOrigin ? { localModelReadinessOrigin } : {}) };
        const response = parseLiveRosterResponse(await this.options.executeLive(childInput));
        this.child(target, plan, captured);
        if (response.ok && 'liveRosterCapture' in response)
          return { ...response, projectDefinition: envelope(captured, response.liveRosterCapture) };
        const rejected = rejectedResponse(captured, response) ?? refusedLead(captured, response);
        if (rejected) return rejected;
        if (!response.ok || !('value' in response)) return held();
        if (response.value.commandId !== captured.commandId ||
            child.connection.lookupRoster(captured.commandId, captured.payload)?.revision !== response.value.revision) throw new TeamOwnerError('hold');
        plan.completed.push(captured.commandId); writeProjectDefinitionPlan(source.store, plan);
      }
      const value = publishRoot();
      plan.phase = 'completed'; writeProjectDefinitionPlan(source.store, plan); this.warm.delete(plan.commandId);
      return { ok: true, value };
    } finally { this.running.delete(plan.commandId); }
  }

  /** Explicit fresh stopped work may abandon unknown native work, but never replays unissued siblings. */
  lookup(target: HostProjectTarget, commandId: string, expected?: unknown) {
    const source = this.describe(target, false);
    if (!source) return undefined;
    const plan = readProjectDefinitionPlan(source.store, commandId);
    if (!plan) return undefined;
    if (plan.logicalHandleId !== target.handleId || plan.logicalScopeDigest !== digest(target.team.definition.scope) ||
        plan.principalId !== this.options.principalId || this.current(target.team).authorityRevision !== plan.authorityRevision ||
        expected !== undefined && digest(replaceRosterPayloadSchema.parse(expected)) !== digest(plan.payload))
      throw new TeamOwnerError('conflict');
    if (plan.phase !== 'completed') return null;
    return target.team.connection.lookupRoster(commandId, plan.payload) ?? null;
  }

  reconcileStopped(target: HostProjectTarget): void {
    const source = this.describe(target);
    if (!source) return;
    const plan = activeProjectDefinitionPlan(source.store);
    if (!plan) return;
    if (this.running.has(plan.commandId)) throw new TeamOwnerError('hold');
    this.options.assertStopped(target.team);
    for (const captured of plan.children) {
      const child = this.child(target, plan, captured); this.options.assertStopped(child);
    }
    plan.phase = 'abandoned'; writeProjectDefinitionPlan(source.store, plan); this.warm.delete(plan.commandId);
  }
}
