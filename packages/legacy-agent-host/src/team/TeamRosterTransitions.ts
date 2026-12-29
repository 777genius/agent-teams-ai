import { nativeRosterSuccessor } from './nativeRosterSuccessor.js';
import { isAuthoredRosterChange, isLeadRuntimeChange, savedSettingsAt, validateAuthoredRosterChanges } from './authoredRosterChanges.js';
import { TeamLiveRosterMembership, validateLiveRosterMembership } from './liveRosterMembership.js';
import { TeamNativeMemberCreation } from './TeamNativeMemberCreation.js';
import { validateNativeMemberCreationRecords } from './validateNativeMemberCreation.js';
import { memberBinding } from './DeliveryRecovery.js';
import { assertTeamExecutionAllowed } from './teamLifecycleAdmission.js';
import { listTeamCommandEntries } from './commandEntries.js';
import { TeamOwnerError } from './contracts.js';
import {
  memberSettingsFingerprint,
  validateMemberSettingsRelaunch,
} from './memberSettingsRelaunch.js';
import { digest, effectId } from './identity.js';
import {
  memberSettingsSchema,
  replaceRosterSchema,
  replaceRosterPayloadSchema,
  savedTeamSettingsSchema,
  teamRosterRevision,
} from './rosterSchema.js';
import type { JsonValue } from '../contracts.js';
import type { AuthoredRosterChange, LeadRuntimeRecord } from './authoredRosterChanges.js';
import type { DeliveryIntent, RuntimeMemberBinding, TeamBinding, TeamGrant, TeamMember } from './contracts.js';
import type { OwnerState } from './ownerState.js';
import type { TeamStore } from './ports.js';
import type {
  ReplaceTeamRoster,
  StoredRosterReceipt,
  TeamRosterConfiguration,
  TeamRosterReceipt,
  TeamSavedSettings,
} from './rosterContracts.js';

/** An unsettled restart has no outcome yet; a rejected one saved nothing. */
function assertLeadRuntimePublished({ leadRuntime }: StoredRosterReceipt): void {
  if (leadRuntime && leadRuntime.phase !== 'published')
    throw new TeamOwnerError(leadRuntime.phase === 'pending' ? 'hold' : 'conflict');
}
const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue;
export function controllerProjection(state: OwnerState, previous: JsonValue): JsonValue {
  if (!previous || typeof previous !== 'object' || Array.isArray(previous))
    throw new TeamOwnerError('hold');
  const metadata = { ...previous };
  if (state.lifecycle) {
    if (state.lifecycle.deletedAt) metadata.deletedAt = state.lifecycle.deletedAt;
    else delete metadata.deletedAt;
  }
  return json({
    ...metadata,
    name: state.binding.teamName,
    ...(state.savedSettings === undefined ? {} : { savedSettings: state.savedSettings }),
    members: state.members.map((member) => ({
      ...member.settings,
      name: member.name,
      // A descriptive saved role must not become controller lead authority.
      role: member.role,
      agentType: member.role === 'lead' ? 'team-lead' : 'general-purpose',
    })),
  });
}

/** Team's saved-roster use case. All publication uses its existing authority fence/state. */
export class TeamRosterTransitions {
  constructor(
    private readonly options: {
      binding: TeamBinding;
      store: TeamStore;
      state(): OwnerState;
      authorize(principalId: string, permission: 'read' | 'admin'): TeamGrant;
      /** Synchronous composition proof outside Team's lock; never allocates/stops anything. */
      assertEditable(members: readonly TeamMember[], excludeOpening?: Promise<unknown>): void;
      invalidate(): void;
    }
  ) {}

  capturedMemberCurrent(principalId: string, expectedRevision: string, expected: Pick<TeamMember, 'memberId' | 'name' | 'role' | 'settings' | 'delivery'>, savedSettings?: OwnerState['savedSettings']): boolean {
    return this.options.store.fenced(() => {
      this.options.authorize(principalId, 'read');
      return this.capturedMemberCurrentInState(this.options.state(), expectedRevision, expected, savedSettings);
    });
  }

  /** Private TeamOwner composition: never accepts a state from an external command. */
  capturedMemberCurrentInState(state: OwnerState, expectedRevision: string, expected: Pick<TeamMember, 'memberId' | 'name' | 'role' | 'settings' | 'delivery'> | undefined, savedSettings?: OwnerState['savedSettings']): boolean {
    this.validate(state);
    return !!expected && nativeRosterSuccessor(state, expectedRevision, expected, savedSettings);
  }

  matchesCaptured(members: readonly Pick<TeamMember, 'memberId' | 'name' | 'role' | 'settings'>[], savedSettings?: OwnerState['savedSettings']): boolean {
    return this.options.store.fenced(() => {
      const state = this.options.state();
      return teamRosterRevision(state.members, state.rosterVersion, state.savedSettings) ===
        teamRosterRevision(members, 0, savedSettings);
    });
  }

  /** Private composition: the settings a captured member was, or will be, published with. */
  savedSettingsAt(revision: string, captured?: TeamSavedSettings): TeamSavedSettings | undefined {
    return this.options.store.fenced(() => {
      const state = this.options.state(); this.validate(state);
      return savedSettingsAt(state, revision, captured);
    });
  }

  /** Private additive native capability; same state, CAS, publication and receipts. */
  nativeCreation(): TeamNativeMemberCreation {
    return new TeamNativeMemberCreation({ ...this.options, validate: state => this.validate(state),
      project: controllerProjection, recover: state => this.recover(state) });
  }

  /** Private admin membership use case; shares this exact state, policy and publication owner. */
  liveMembership(): TeamLiveRosterMembership {
    return new TeamLiveRosterMembership({ ...this.options,
      validate: state => this.validate(state), members: (state, input) => this.members(state, input),
      settings: (state, input) => {
        validateMemberSettingsRelaunch(this.options.binding, state, input, input.expectedRevision);
        return this.settingsReceiptMember(state, input);
      },
      assertNoPending: commandId => this.assertNoPendingCommands(commandId),
      project: controllerProjection, recover: state => this.recover(state) });
  }

  /** Resume only this already-decided config projection; never rerun membership policy. */
  recover(state: OwnerState): void {
    if (!state.rosterProjection) return;
    this.validate(state);
    const { before, after } = state.rosterProjection;
    const current = this.options.store.read<unknown>('../config.json');
    if (digest(current ?? null) !== digest(after)) {
      if (digest(current ?? null) !== digest(before)) throw new TeamOwnerError('hold');
      this.options.store.write('../config.json', after);
    }
    delete state.rosterProjection;
    this.options.store.write('state.json', state);
    this.options.invalidate();
  }

  read(principalId: string): TeamRosterConfiguration {
    return this.options.store.fenced(() => {
      this.options.authorize(principalId, 'read');
      const state = this.options.state();
      this.validate(state);
      const revision = teamRosterRevision(state.members, state.rosterVersion, state.savedSettings);
      return structuredClone({
        revision,
        ...(state.savedSettings === undefined ? {} : { savedSettings: state.savedSettings }),
        members: state.members.map(({ memberId, name, role, settings }) => ({
          memberId,
          name,
          role,
          settingsFingerprint: memberSettingsFingerprint(this.options.binding, revision, memberId),
          settings: settings ?? {},
        })),
        removedMembers: (state.removedMembers ?? []).map(
          ({ memberId, name, removedAt, settings, removalCommandId, removalRevision }) => ({
            memberId,
            name,
            removedAt,
            ...(removalCommandId === undefined ? {} : { removalCommandId, removalRevision }),
            settings: settings ?? {},
          })
        ),
      });
    });
  }

  lookup(
    principalId: string,
    commandId: string,
    expected?: Omit<ReplaceTeamRoster, 'commandId'>
  ): TeamRosterReceipt | undefined {
    if (
      typeof commandId !== 'string' ||
      !commandId ||
      commandId.length > 256 ||
      commandId.includes('\0')
    )
      throw new TeamOwnerError('invalid');
    return this.options.store.fenced(() => {
      this.options.authorize(principalId, 'read');
      const state = this.options.state();
      this.validate(state);
      const receipt = state.rosterCommands?.find((item) => item.commandId === commandId);
      if (receipt?.principalId !== undefined && receipt.principalId !== principalId)
        throw new TeamOwnerError('forbidden');
      let verified: ReplaceTeamRoster | undefined;
      if (expected !== undefined) {
        const payload = replaceRosterPayloadSchema.safeParse(expected);
        if (!payload.success) throw new TeamOwnerError('invalid');
        const parsed = replaceRosterSchema.safeParse({ ...payload.data, commandId });
        if (!parsed.success) throw new TeamOwnerError('invalid');
        if (
          receipt &&
          receipt.fingerprint !== this.replacementFingerprint(principalId, parsed.data)
        )
          throw new TeamOwnerError('conflict');
        verified = parsed.data;
      }
      if (receipt?.liveMembership && receipt.liveMembership.phase !== 'completed')
        throw new TeamOwnerError(receipt.liveMembership.rejection ?? 'hold');
      if (receipt) assertLeadRuntimePublished(receipt);
      if (!receipt) return undefined;
      const result: TeamRosterReceipt = { commandId: receipt.commandId, revision: receipt.revision };
      const intent = verified?.memberSettingsRelaunch;
      if (intent && verified) {
        // The verified original payload binds the original member through its old owner-issued token.
        // Historical receipts may lack the retained ID; require an exact unique identity witness.
        const expectedRevision = verified.expectedRevision;
        const ids = receipt.settingsMemberId === undefined
          ? [...state.members, ...(state.removedMembers ?? [])].map(member => member.memberId)
          : [receipt.settingsMemberId];
        const matches = ids.filter(id =>
          memberSettingsFingerprint(this.options.binding, expectedRevision, id) === intent.expectedFingerprint);
        if (matches.length !== 1) throw new TeamOwnerError('hold');
        result.settingsFingerprint = memberSettingsFingerprint(this.options.binding, receipt.revision, matches[0]!);
      }
      return result;
    });
  }

  replace(principalId: string, raw: ReplaceTeamRoster): TeamRosterReceipt {
    return this.replaceWhileOpening(principalId, raw);
  }

  /** Trusted Runtime composition; excludes only its original tracked operation. */
  replaceWhileOpening(
    principalId: string,
    raw: ReplaceTeamRoster,
    excludeOpening?: Promise<unknown>
  ): TeamRosterReceipt {
    const parsed = replaceRosterSchema.safeParse(raw);
    if (!parsed.success) throw new TeamOwnerError('invalid');
    const input = structuredClone(parsed.data);
    const fingerprint = this.replacementFingerprint(principalId, input);
    const captured = this.options.store.fenced(() => {
      const grant = this.options.authorize(principalId, 'admin');
      this.options.authorize(principalId, 'read');
      const state = structuredClone(this.options.state());
      this.validate(state);
      if (
        this.options.store.read(`commands/${digest(input.commandId)}.json`) ||
        state.runtimeCaptures?.some((item) => item.commandId === input.commandId)
      )
        throw new TeamOwnerError('conflict');
      const prior = this.replay(state, principalId, input.commandId, fingerprint);
      if (prior) return { prior };
      assertTeamExecutionAllowed(state, this.options.store);
      if (
        teamRosterRevision(state.members, state.rosterVersion, state.savedSettings) !==
        input.expectedRevision
      )
        throw new TeamOwnerError('conflict');
      validateMemberSettingsRelaunch(this.options.binding, state, input, input.expectedRevision);
      const members = this.members(state, input);
      const savedSettings = input.savedSettings ?? state.savedSettings;
      const changed =
        teamRosterRevision(members, state.rosterVersion, savedSettings) !== input.expectedRevision;
      if (changed) this.assertNoPendingCommands();
      return { state, members, savedSettings, changed, authorityRevision: grant.revision ?? 1 };
    });
    if (captured.prior) return captured.prior;
    if (captured.changed)
      this.options.assertEditable(structuredClone(captured.state!.members), excludeOpening);
    // No await separates Runtime's proof from current authority/revision publication.
    return this.options.store.fenced(() => {
      const grant = this.options.authorize(principalId, 'admin');
      this.options.authorize(principalId, 'read');
      const state = this.options.state();
      if (
        this.options.store.read(`commands/${digest(input.commandId)}.json`) ||
        state.runtimeCaptures?.some((item) => item.commandId === input.commandId)
      )
        throw new TeamOwnerError('conflict');
      const prior = this.replay(state, principalId, input.commandId, fingerprint);
      if (prior) return prior;
      assertTeamExecutionAllowed(state, this.options.store);
      if (
        (grant.revision ?? 1) !== captured.authorityRevision ||
        teamRosterRevision(state.members, state.rosterVersion, state.savedSettings) !==
          input.expectedRevision
      )
        throw new TeamOwnerError('conflict');
      if ((state.rosterCommands?.length ?? 0) >= 1024) throw new TeamOwnerError('hold');
      const next = structuredClone(state);
      if (captured.changed) {
        this.assertNoPendingCommands();
        const members = captured.members!;
        const removed = state.members.filter(
          (member) => !members.some((item) => item.memberId === member.memberId)
        );
        next.removedMembers = [
          ...(state.removedMembers ?? []).filter(
            (member) => !members.some((item) => item.memberId === member.memberId)
          ),
          ...removed.map((member) => ({
            ...member, removedAt: new Date().toISOString(), removalCommandId: input.commandId,
          })),
        ];
        for (const grant of next.grants) {
          if (
            state.members.some(
              (member) =>
                member.name === grant.memberName && (member.delivery || removed.includes(member))
            ) &&
            !grant.revoked
          ) {
            grant.revoked = true;
            grant.revision = (grant.revision ?? 1) + 1;
          }
        }
        // Released native targets belong to the old capture, never new settings.
        next.members = members.map(({ delivery: _oldDelivery, ...member }) => member);
        if (captured.savedSettings !== undefined) next.savedSettings = captured.savedSettings;
        next.rosterVersion = (state.rosterVersion ?? 0) + 1;
        const before = this.options.store.read<JsonValue>('../config.json');
        if (!before || typeof before !== 'object' || Array.isArray(before))
          throw new TeamOwnerError('hold');
        next.rosterProjection = {
          before,
          after: controllerProjection(next, before),
        };
      }
      const receipt = {
        commandId: input.commandId,
        revision: teamRosterRevision(next.members, next.rosterVersion, next.savedSettings),
      };
      for (const removed of next.removedMembers ?? [])
        if (removed.removalCommandId === input.commandId) removed.removalRevision = receipt.revision;
      next.rosterCommands = [
        ...(state.rosterCommands ?? []),
        { ...receipt, principalId, fingerprint, expectedRevision: input.expectedRevision,
          ...this.settingsReceiptMember(state, input) },
      ];
      this.validate(next);
      // Decision and original receipt are one atomic Team state publication.
      this.options.store.write('state.json', next);
      this.options.invalidate();
      this.recover(next);
      return receipt;
    });
  }

  /** Original pre-CAS revision is private provenance, never selected by a later renderer. */
  readExpectation(principalId: string, commandId: string): { revision: string; expectedRevision: string } | undefined {
    return this.options.store.fenced(() => {
      this.options.authorize(principalId, 'read');
      const state = this.options.state(); this.validate(state);
      const row = state.rosterCommands?.find(row => row.commandId === commandId);
      if (!row) return undefined;
      if (row.principalId !== principalId) throw new TeamOwnerError('forbidden');
      const expectedRevision = row.expectedRevision ?? row.liveMembership?.input.expectedRevision ?? row.nativeCreation?.expectedRosterRevision;
      if (!expectedRevision || !/^[a-f0-9]{64}$/.test(expectedRevision)) throw new TeamOwnerError('hold');
      return { revision: row.revision, expectedRevision };
    });
  }

  /** Authored text/metadata may change while original native bindings and runtime choices stay captured. */
  replaceAuthored(principalId: string, raw: ReplaceTeamRoster): TeamRosterReceipt | undefined {
    const input = replaceRosterSchema.parse(raw), fingerprint = this.replacementFingerprint(principalId, input);
    return this.options.store.fenced(() => {
      const state = this.administered(principalId);
      const prior = this.replay(state, principalId, input.commandId, fingerprint);
      if (prior) return prior;
      const change = this.inPlace(state, principalId, input);
      if (!change) return undefined;
      this.assertNoPendingCommands();
      return this.publishReceipt(change.next, { ...change.receipt, ...(change.edge ? { authored: change.edge } : {}) });
    });
  }

  /** The settings a lead-only restart would publish, or undefined when this edit needs another path. */
  previewLeadRuntime(principalId: string, raw: ReplaceTeamRoster, source: RuntimeMemberBinding): TeamSavedSettings | undefined {
    const input = replaceRosterSchema.parse(raw);
    return this.options.store.fenced(() => {
      const change = this.leadChange(this.administered(principalId), principalId, input, source);
      return change && structuredClone(change.next.savedSettings);
    });
  }

  /** Durable before the lead stops. Until it is settled no other roster edit may move this revision. */
  beginLeadRuntime(principalId: string, raw: ReplaceTeamRoster, source: RuntimeMemberBinding): LeadRuntimeRecord {
    const input = replaceRosterSchema.parse(raw);
    return this.options.store.fenced(() => {
      const state = this.administered(principalId), prior = this.leadIntent(state, principalId, input, source);
      if (prior) return structuredClone(prior.leadRuntime);
      const change = this.leadChange(state, principalId, input, source);
      if (!change) throw new TeamOwnerError('invalid');
      const leadRuntime = { phase: 'pending' as const, source: memberBinding(source), input };
      this.publishReceipt(structuredClone(state), { ...change.receipt, revision: input.expectedRevision, leadRuntime });
      return structuredClone(leadRuntime);
    });
  }

  /** Called only once the lead's replacement generation is ready; no member, grant or binding changes here. */
  publishLeadRuntime(principalId: string, raw: ReplaceTeamRoster, source: RuntimeMemberBinding,
    successor: RuntimeMemberBinding): TeamRosterReceipt {
    return this.settleLeadRuntime(principalId, raw, source, successor);
  }

  /** The restart ended on the earlier selection or stopped; its settings were never published. */
  rejectLeadRuntime(principalId: string, raw: ReplaceTeamRoster, source: RuntimeMemberBinding): void {
    this.settleLeadRuntime(principalId, raw, source);
  }

  /** Private composition: the durable outcome of one lead restart command. */
  leadRuntime(commandId: string): LeadRuntimeRecord | undefined {
    return this.options.store.fenced(() => {
      const state = this.options.state(); this.validate(state);
      return structuredClone(state.rosterCommands?.find(row => row.commandId === commandId)?.leadRuntime);
    });
  }

  /** The one restart whose result is not recorded yet, with the principal that began it. */
  pendingLeadRuntime(): { principalId: string; source: RuntimeMemberBinding; input: ReplaceTeamRoster } | undefined {
    return this.options.store.fenced(() => {
      for (const { principalId, leadRuntime } of this.options.state().rosterCommands ?? [])
        if (leadRuntime?.phase === 'pending')
          return structuredClone({ principalId, source: leadRuntime.source, input: leadRuntime.input });
      return undefined;
    });
  }

  private settleLeadRuntime(principalId: string, raw: ReplaceTeamRoster, source: RuntimeMemberBinding,
    successor?: RuntimeMemberBinding): TeamRosterReceipt {
    const input = replaceRosterSchema.parse(raw);
    return this.options.store.fenced(() => {
      const state = this.administered(principalId), row = this.leadIntent(state, principalId, input, source);
      if (!row) throw new TeamOwnerError('conflict');
      const record = row.leadRuntime;
      if (record.phase !== 'pending') {
        if (record.phase === 'published' ? !successor || digest(record.successor) !== digest(memberBinding(successor)) : successor)
          throw new TeamOwnerError('conflict');
        return { commandId: row.commandId, revision: row.revision };
      }
      const others = { ...state, rosterCommands: state.rosterCommands!.filter(item => item.commandId !== row.commandId) };
      if (!successor)
        return this.publishReceipt(structuredClone(others), { ...row, leadRuntime: { ...record, phase: 'rejected' } });
      const change = this.leadChange(others, principalId, input, source, successor);
      if (!change) throw new TeamOwnerError('hold');
      return this.publishReceipt(change.next, change.receipt);
    });
  }

  private administered(principalId: string): OwnerState {
    this.options.authorize(principalId, 'admin'); this.options.authorize(principalId, 'read');
    const state = this.options.state(); this.validate(state);
    return state;
  }

  private leadIntent(state: OwnerState, principalId: string, input: ReplaceTeamRoster, source: RuntimeMemberBinding) {
    const row = state.rosterCommands?.find(item => item.commandId === input.commandId);
    if (!row) return undefined;
    if (!row.leadRuntime || row.principalId !== principalId || row.fingerprint !== this.replacementFingerprint(principalId, input) ||
        digest(row.leadRuntime.source) !== digest(memberBinding(source))) throw new TeamOwnerError('conflict');
    return { ...row, leadRuntime: row.leadRuntime };
  }

  /** The whole publication is built and validated here, so a refusal always precedes the lead's stop. */
  private leadChange(state: OwnerState, principalId: string, input: ReplaceTeamRoster, rawSource: RuntimeMemberBinding,
    rawSuccessor?: RuntimeMemberBinding) {
    const source = memberBinding(rawSource), lead = state.members.find(row => row.role === 'lead');
    // Any ready successor has this shape; its real generation is only known after the restart.
    const successor = rawSuccessor ? memberBinding(rawSuccessor) : { ...source, generation: 'x'.repeat(256) };
    const change = this.inPlace(state, principalId, input, true);
    if (!change?.edge) return undefined;
    if (!lead?.delivery || digest({ ...memberBinding(lead.delivery), generation: null }) !== digest({ ...source, generation: null }))
      throw new TeamOwnerError('hold');
    // Messages queued for the restarted lead keep their own binding and follow it later.
    this.assertNoUnsettledMembership(state);
    const receipt = { ...change.receipt, leadRuntime: { phase: 'published' as const, source, successor, change: change.edge } };
    this.validate({ ...change.next, rosterCommands: [...(change.next.rosterCommands ?? []), receipt] });
    return { next: change.next, receipt };
  }

  /** The next state of an edit which keeps every captured binding, or undefined when it needs a relaunch. */
  private inPlace(state: OwnerState, principalId: string, input: ReplaceTeamRoster, leadOnly = false) {
    assertTeamExecutionAllowed(state, this.options.store);
    if (teamRosterRevision(state.members, state.rosterVersion, state.savedSettings) !== input.expectedRevision)
      throw new TeamOwnerError('conflict');
    validateMemberSettingsRelaunch(this.options.binding, state, input, input.expectedRevision);
    const members = this.members(state, input), savedSettings = input.savedSettings ?? state.savedSettings;
    if (!(leadOnly ? isLeadRuntimeChange(input, state.members, members, state.savedSettings, savedSettings)
      : isAuthoredRosterChange(state.members, members, state.savedSettings, savedSettings))) return undefined;
    if (this.options.store.read(`commands/${digest(input.commandId)}.json`) ||
        state.runtimeCaptures?.some(row => row.commandId === input.commandId)) throw new TeamOwnerError('conflict');
    const next = structuredClone(state);
    const changed = teamRosterRevision(members, state.rosterVersion, savedSettings) !== input.expectedRevision;
    if (changed) {
      if (!leadOnly) next.members = members;
      if (savedSettings === undefined) delete next.savedSettings; else next.savedSettings = savedSettings;
      next.rosterVersion = (state.rosterVersion ?? 0) + 1;
      const before = this.options.store.read<JsonValue>('../config.json');
      if (!before || typeof before !== 'object' || Array.isArray(before)) throw new TeamOwnerError('hold');
      next.rosterProjection = { before, after: controllerProjection(next, before) };
    }
    const revision = teamRosterRevision(next.members, next.rosterVersion, next.savedSettings);
    const receipt: StoredRosterReceipt = { commandId: input.commandId, revision, principalId,
      fingerprint: this.replacementFingerprint(principalId, input), expectedRevision: input.expectedRevision,
      ...this.settingsReceiptMember(state, input) };
    const edge: AuthoredRosterChange | undefined = changed ? { input, beforeVersion: state.rosterVersion ?? 0,
      afterVersion: next.rosterVersion!, beforeRevision: input.expectedRevision, afterRevision: revision,
      before: structuredClone(state.members), after: structuredClone(next.members),
      ...(state.savedSettings ? { beforeSettings: state.savedSettings } : {}),
      ...(next.savedSettings ? { afterSettings: next.savedSettings } : {}) } : undefined;
    return { next, receipt, edge };
  }

  private publishReceipt(next: OwnerState, receipt: StoredRosterReceipt): TeamRosterReceipt {
    next.rosterCommands = [...(next.rosterCommands ?? []), receipt];
    this.validate(next); this.options.store.write('state.json', next); this.options.invalidate(); this.recover(next);
    return { commandId: receipt.commandId, revision: receipt.revision };
  }

  private settingsReceiptMember(state: OwnerState, input: ReplaceTeamRoster): { settingsMemberId?: string } {
    const intent = input.memberSettingsRelaunch;
    if (!intent) return {};
    const member = state.members.find(row => row.name === intent.memberName);
    if (!member || memberSettingsFingerprint(this.options.binding, input.expectedRevision, member.memberId) !== intent.expectedFingerprint)
      throw new TeamOwnerError('hold');
    return { settingsMemberId: member.memberId };
  }

  private replacementFingerprint(principalId: string, input: ReplaceTeamRoster): string {
    return digest({
      binding: this.options.binding,
      principalId,
      operation: 'roster.replace',
      input,
    });
  }

  private replay(
    state: OwnerState,
    principalId: string,
    commandId: string,
    fingerprint: string
  ): TeamRosterReceipt | undefined {
    const prior = state.rosterCommands?.find((item) => item.commandId === commandId);
    if (!prior) return undefined;
    if (prior.principalId !== principalId || prior.fingerprint !== fingerprint)
      throw new TeamOwnerError('conflict');
    if (prior.liveMembership && prior.liveMembership.phase !== 'completed')
      throw new TeamOwnerError(prior.liveMembership.rejection ?? 'hold');
    assertLeadRuntimePublished(prior);
    return { commandId, revision: prior.revision };
  }

  private members(state: OwnerState, input: ReplaceTeamRoster): TeamMember[] {
    const leads = state.members.filter((member) => member.role === 'lead');
    if (leads.length !== 1) throw new TeamOwnerError('hold');
    const lead = leads[0]!;
    const names = new Set([lead.name.toLowerCase(), 'user', 'team-lead']);
    return [
      lead,
      ...input.members.map(({ name, ...settings }) => {
        const suffix = name.match(/-(\d+)$/);
        if (names.has(name.toLowerCase()) || (suffix && Number(suffix[1]) >= 2))
          throw new TeamOwnerError('invalid');
        names.add(name.toLowerCase());
        const active = state.members.find(
          (member) => member.name.toLowerCase() === name.toLowerCase()
        );
        const retired = state.removedMembers?.find(
          (member) => member.name.toLowerCase() === name.toLowerCase()
        );
        const prior = active ?? retired;
        // Renames have a separate identity/history use case, never infer one from casing.
        if (prior && prior.name !== name) throw new TeamOwnerError('invalid');
        return {
          ...(active ?? {
            memberId:
              retired?.memberId ??
              effectId('roster-member', this.options.binding.teamId, input.commandId, name),
            role: 'member' as const,
          }),
          name,
          settings,
        };
      }),
    ];
  }

  private assertNoUnsettledMembership(state: OwnerState, originalLiveCommandId?: string): void {
    if (state.rosterCommands?.some(row => row.liveMembership &&
        !['completed', 'rejected'].includes(row.liveMembership.phase) && row.commandId !== originalLiveCommandId))
      throw new TeamOwnerError('hold');
    if (state.rosterCommands?.some(row => row.leadRuntime?.phase === 'pending')) throw new TeamOwnerError('hold');
    if (state.rosterCommands?.some(row => row.nativeCreation && !['completed', 'held'].includes(row.nativeCreation.phase))) throw new TeamOwnerError('hold');
  }

  private assertNoPendingCommands(originalLiveCommandId?: string): void {
    this.assertNoUnsettledMembership(this.options.state(), originalLiveCommandId);
    const pending = listTeamCommandEntries(this.options.store).some(
      (receipt) => !['completed', 'rejected'].includes(receipt.phase)
    );
    const delivery = this.options.store.list<DeliveryIntent>('outbox').some((intent) => {
      if (!['pending', 'admitted', 'not_admitted'].includes(intent.phase))
        throw new TeamOwnerError('hold');
      // Admission completed this Team handoff. Its cached receipt is not a
      // live input observation; the synchronous Runtime proof owns that check.
      return intent.phase === 'pending';
    });
    if (pending || delivery) throw new TeamOwnerError('hold');
  }

  private validate(state: OwnerState): void {
    validateAuthoredRosterChanges(state);
    validateNativeMemberCreationRecords(state);
    validateLiveRosterMembership(state);
    if (
      !Number.isSafeInteger(state.rosterVersion ?? 0) ||
      (state.rosterVersion ?? 0) < 0 ||
      (state.rosterVersion ?? 0) >= Number.MAX_SAFE_INTEGER ||
      !Array.isArray(state.members) ||
      (state.removedMembers !== undefined && !Array.isArray(state.removedMembers)) ||
      (state.rosterCommands !== undefined && !Array.isArray(state.rosterCommands)) ||
      state.members.length > 256 ||
      (state.removedMembers?.length ?? 0) > 1024 ||
      (state.rosterCommands?.length ?? 0) > 1024 ||
      (state.savedSettings !== undefined &&
        !savedTeamSettingsSchema.safeParse(state.savedSettings).success) ||
      Buffer.byteLength(JSON.stringify(state)) > 1024 * 1024
    )
      throw new TeamOwnerError('hold');
    for (const member of [...state.members, ...(state.removedMembers ?? [])])
      if (
        !member ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(member.memberId) ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(member.name) ||
        !['lead', 'member'].includes(member.role) ||
        !memberSettingsSchema.safeParse(member.settings ?? {}).success
      )
        throw new TeamOwnerError('hold');
    const all = [...state.members, ...(state.removedMembers ?? [])];
    if (
      new Set(all.map((member) => member.memberId)).size !== all.length ||
      new Set(state.members.map((member) => member.name.toLowerCase())).size !==
        state.members.length
    )
      throw new TeamOwnerError('hold');
    if (
      new Set(state.rosterCommands?.map((item) => item.commandId)).size !==
      (state.rosterCommands?.length ?? 0)
    )
      throw new TeamOwnerError('hold');
    for (const receipt of state.rosterCommands ?? [])
      if (
        !/^[a-f0-9]{64}$/.test(receipt.fingerprint) ||
        !/^[a-f0-9]{64}$/.test(receipt.revision) ||
        (receipt.settingsMemberId !== undefined &&
          (typeof receipt.settingsMemberId !== 'string' ||
            !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(receipt.settingsMemberId))) ||
        typeof receipt.commandId !== 'string' ||
        !receipt.commandId ||
        receipt.commandId.length > 256 ||
        typeof receipt.principalId !== 'string' ||
        !receipt.principalId ||
        receipt.principalId.length > 256
      )
        throw new TeamOwnerError('hold');
    if (state.rosterProjection) {
      const { before, after } = state.rosterProjection;
      if (
        !before ||
        typeof before !== 'object' ||
        Array.isArray(before) ||
        digest(after) !== digest(controllerProjection(state, before))
      )
        throw new TeamOwnerError('hold');
    }
  }
}
