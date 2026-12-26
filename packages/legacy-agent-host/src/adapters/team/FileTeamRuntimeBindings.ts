import { validateNativeLaunchAdditions } from '../../team-launch/nativeLaunchAddition.js';
import { validateLaunchRecord } from '../../team-launch/validateLaunchRecord.js';
import { validateMemberSelectionChain } from '../../team-launch/memberActions.js';
import type { ActionLaunchRecord } from '../../team-launch/memberActions.js';
import { runtimeDigest, normalizeBinding } from '../../runtime/identity.js';
import { TeamOwnerError } from '../../team/contracts.js';
import {
  sameProfileDigestPair,
  validProfileDigestPairs,
} from '../../management/commandIdentity.js';
import type { ProfileDigestIdentity } from '../../management/commandIdentity.js';
import { validateRestoreJournal } from '../../team-launch/validateRestoreJournal.js';
import {
  validateLiveLaunchPreparation,
  liveRosterSegment,
  liveRosterMemberBlocked,
  liveRosterValidationRecord,
} from '../../team-launch/liveRosterMembership.js';
import { replacedRestoration } from '../../team-launch/restoreRecipe.js';
import type { RuntimeMemberBinding } from '../../team/contracts.js';
import type { TeamRuntimeBindings, TeamRuntimeSelection, TeamStore } from '../../team/ports.js';
import type {
  ExpectedLaunchMember,
  LaunchAttempt,
  TeamLaunchRecord,
} from '../../team-launch/contracts.js';

interface ValidatedLaunch {
  name: string;
  runId: string;
  text: string;
  row: TeamLaunchRecord;
  fullValidation: boolean;
}

/** Read-only projection of the one authoritative launch record, never a second registry. */
export class FileTeamRuntimeBindings implements TeamRuntimeBindings {
  private validated: ValidatedLaunch | undefined;
  constructor(private readonly store: Pick<TeamStore, 'read'>) {}

  private read(initial: RuntimeMemberBinding): TeamLaunchRecord | undefined {
    const previous = this.validated;
    this.validated = undefined;
    let completed: ValidatedLaunch | undefined;
    try {
      const runId = initial.runId,
        name =
          typeof runId === 'string' && previous?.runId === runId
            ? previous.name
            : `launches/${runtimeDigest(runId)}.json`;
      const selected: {
        token?: object;
        entry?: { text: string; row: TeamLaunchRecord } | undefined;
      } = {};
      const value = this.store.read<unknown>(name, (text) => {
        // No parsed row escapes into a store wrapper, and each invocation replaces the token.
        selected.token = Object.freeze({});
        selected.entry = undefined;
        selected.entry = {
          text,
          row:
            previous?.name === name && previous.runId === runId && previous.text === text
              ? previous.row
              : (JSON.parse(text) as TeamLaunchRecord),
        };
        return selected.token;
      });
      if (value === undefined) return undefined;
      if (!selected.entry || value !== selected.token)
        return this.validate(value as TeamLaunchRecord, initial.runId);
      const { text, row } = selected.entry;
      if (previous?.name !== name || previous.runId !== runId || previous.text !== text)
        this.validate(row, initial.runId);
      else if (row.definition.launchId !== initial.runId) throw new TeamOwnerError('hold');
      // Size bounds reuse only; fresh reads, authority and larger valid records keep their old path.
      if (initial.runId === runId && Buffer.byteLength(text, 'utf8') <= 1024 * 1024)
        completed = {
          name,
          runId,
          text,
          row,
          fullValidation: previous?.row === row && previous.fullValidation === true,
        };
      return row;
    } finally {
      // An outer failure also discards any entry published by a reentrant read.
      this.validated = completed;
    }
  }
  private validate(row: TeamLaunchRecord, runId: string): TeamLaunchRecord {
    if (
      row.schemaVersion !== 1 ||
      !row.definition ||
      !Array.isArray(row.definition.members) ||
      row.definition.members.some((member) => !validProfileDigestPairs(member)) ||
      row.definition.launchId !== runId ||
      runtimeDigest(row.definition) !== row.fingerprint
    )
      throw new TeamOwnerError('hold');
    try {
      validateNativeLaunchAdditions(row);
      validateRestoreJournal(row);
      validateMemberSelectionChain(row as ActionLaunchRecord);
      validateLiveLaunchPreparation(row);
    } catch {
      throw new TeamOwnerError('hold');
    }
    return row;
  }
  /** Structural proof belongs only to the same privately decoded bytes, never to a caller row. */
  private validateFull(record: TeamLaunchRecord): void {
    const entry = this.validated;
    if (entry?.row === record && entry.fullValidation) return;
    validateLaunchRecord(
      liveRosterValidationRecord(record),
      record.fingerprint,
      record.definition.members.length
    );
    if (this.validated === entry && entry?.row === record) entry.fullValidation = true;
  }
  private sameMember(initial: RuntimeMemberBinding, value: RuntimeMemberBinding): boolean {
    return (
      value.backendId === initial.backendId &&
      value.teamId === initial.teamId &&
      value.runId === initial.runId &&
      value.memberId === initial.memberId
    );
  }
  current(initial: RuntimeMemberBinding, checkpointRef?: string): TeamRuntimeSelection | undefined {
    return this.currentOriginal(initial, checkpointRef)?.selection;
  }

  /** Actual parent pairs also exist in historical records without a runtime generation.
   * Trusted composition retains its Team/store fence and full original guard around this read. */
  profileOriginal(initial: RuntimeMemberBinding): {
    selection: TeamRuntimeSelection | undefined;
    pairs:
      | {
          configurationDigest: string;
          configurationIdentity?: ProfileDigestIdentity;
          baseConfigurationDigest: string;
          baseConfigurationIdentity?: ProfileDigestIdentity;
        }
      | undefined;
  } {
    const original = this.currentOriginal(initial);
    if (!original) return { selection: undefined, pairs: undefined };
    const { member, record } = original;
    try {
      this.validateFull(record);
      if (
        !validProfileDigestPairs(member) ||
        !/^[a-f0-9]{64}$/.test(member.configurationDigest ?? '') ||
        !/^[a-f0-9]{64}$/.test(member.baseConfigurationDigest ?? '')
      )
        throw new TeamOwnerError('hold');
    } catch {
      throw new TeamOwnerError('hold');
    }
    return {
      selection: original.selection,
      pairs: structuredClone({
        configurationDigest: member.configurationDigest!,
        ...(member.configurationIdentity
          ? { configurationIdentity: member.configurationIdentity }
          : {}),
        baseConfigurationDigest: member.baseConfigurationDigest!,
        ...(member.baseConfigurationIdentity
          ? { baseConfigurationIdentity: member.baseConfigurationIdentity }
          : {}),
      }),
    };
  }

  private currentOriginal(initial: RuntimeMemberBinding, checkpointRef?: string) {
    const row = this.read(initial);
    if (!row) {
      if (checkpointRef !== undefined) throw new TeamOwnerError('hold');
      return undefined;
    }
    // These private values belong to this completed read and its synchronous projection only.
    const initialBinding = normalizeBinding(initial),
      initialDigest = runtimeDigest(initialBinding);
    // Team may have published this exact delivery immediately before launch selection.
    // Its captured metadata permits the original authority read, never work or a checkpoint.
    const pending = (row.liveMembership ?? []).filter(
      (value) =>
        ['captured', 'held'].includes(value.phase) &&
        value.selected?.binding &&
        runtimeDigest(value.selected.binding) === initialDigest
    );
    if (pending.length > 1 || (pending.length && checkpointRef !== undefined))
      throw new TeamOwnerError('hold');
    const segment =
      pending.length === 1
        ? { member: pending[0]!.selected!, current: false }
        : liveRosterSegment(row, initialBinding);
    const member =
      segment?.member ??
      row.definition.members.find((value) => value.memberId === initial.memberId);
    if (
      !member?.binding ||
      !validProfileDigestPairs(member) ||
      !this.sameMember(initial, member.binding)
    )
      throw new TeamOwnerError('hold');
    // Predecessor records did not contain a numeric runtime generation. They may
    // describe their original selection, but cannot introduce a replacement.
    if (member.runtimeGeneration === undefined) {
      if (
        checkpointRef !== undefined ||
        runtimeDigest(normalizeBinding(member.binding)) !== initialDigest
      )
        throw new TeamOwnerError('hold');
      return { member, record: row, selection: undefined };
    }
    if (
      !Number.isSafeInteger(member.runtimeGeneration) ||
      member.runtimeGeneration < 0 ||
      !/^[a-f0-9]{64}$/.test(member.configurationDigest ?? '') ||
      !/^[a-f0-9]{64}$/.test(member.baseConfigurationDigest ?? '')
    )
      throw new TeamOwnerError('hold');
    const binding = normalizeBinding(member.binding),
      bindingDigest = runtimeDigest(binding);
    const actions = (row as ActionLaunchRecord).memberActions ?? [];
    const selectedAction = actions.some(
      (a) =>
        a.phase === 'selected' &&
        a.input.memberId === member.memberId &&
        runtimeDigest(a.selected.binding) === bindingDigest
    );
    const originalKnown =
      bindingDigest === initialDigest ||
      actions.some(
        (a) =>
          a.input.memberId === member.memberId &&
          (runtimeDigest(a.source.binding) === initialDigest ||
            runtimeDigest(a.selected.binding) === initialDigest)
      ) ||
      row.restorations?.some(
        (r) =>
          runtimeDigest(r.member.restore?.sourceBinding) === initialDigest ||
          (r.replaces !== undefined && runtimeDigest(r.replaces) === initialDigest)
      );
    if (!originalKnown || (!member.restore && !selectedAction && bindingDigest !== initialDigest))
      throw new TeamOwnerError('hold');
    if (
      member.restore &&
      (!this.sameMember(initial, member.restore.sourceBinding) ||
        member.restore.sourceBinding.generation === binding.generation ||
        !/^cp1-[a-f0-9]{64}$/.test(member.restore.reference) ||
        !member.restore.commandId ||
        member.restore.commandId.length > 256)
    )
      throw new TeamOwnerError('hold');
    const configuration = this.configuration(row, member);
    const changed = member.restore
      ? row.restorations?.find(
          (item) =>
            item.configuration !== undefined &&
            item.commandId === member.restore!.commandId &&
            item.member.memberId === member.memberId &&
            runtimeDigest(item.member.binding) === bindingDigest
        )?.source
      : undefined;
    const earlier = changed && this.configuration(row, changed);
    const selection: TeamRuntimeSelection = structuredClone({
      binding,
      skipped: member.skipped,
      workAllowed:
        !member.skipped &&
        segment?.current !== false &&
        !liveRosterMemberBlocked(row, member.memberId) &&
        !actions.some(
          (a) =>
            a.input.memberId === member.memberId &&
            (a.phase === 'requested' || a.phase === 'closed' || a.phase === 'unallocated')
        ),
      generation: member.runtimeGeneration,
      configurationDigest: member.configurationDigest!,
      ...(member.configurationIdentity
        ? { configurationIdentity: member.configurationIdentity }
        : {}),
      baseConfigurationDigest: member.baseConfigurationDigest!,
      ...(member.baseConfigurationIdentity
        ? { baseConfigurationIdentity: member.baseConfigurationIdentity }
        : {}),
      ...(configuration === undefined ? {} : { configuration }),
      ...(member.restore ? { restore: member.restore } : {}),
      ...(changed
        ? {
            restoreSource: {
              ...(earlier === undefined ? {} : { configuration: earlier }),
              configRevision: changed.configRevision!,
              generation: changed.runtimeGeneration!,
              configurationDigest: changed.configurationDigest!,
              ...(changed.configurationIdentity
                ? { configurationIdentity: changed.configurationIdentity }
                : {}),
            },
          }
        : {}),
      ...(checkpointRef === undefined
        ? {}
        : {
            checkpointSource: this.checkpointSource(row, member, binding, checkpointRef),
          }),
    });
    return { member, record: row, selection };
  }
  /** Launch options of this exact base and revision: a later selection, else the preparation. */
  private configuration(row: TeamLaunchRecord, member: ExpectedLaunchMember) {
    const matches = (item: {
      memberId: string;
      configRevision: string | null;
      baseConfigurationDigest?: string;
      baseConfigurationIdentity?: ProfileDigestIdentity;
    }) =>
      item.memberId === member.memberId &&
      sameProfileDigestPair(
        item.baseConfigurationDigest,
        item.baseConfigurationIdentity,
        member.baseConfigurationDigest,
        member.baseConfigurationIdentity
      ) &&
      item.configRevision === member.configRevision;
    return (
      row.restorations?.find((item) => item.configuration !== undefined && matches(item.member))
        ?.configuration ?? row.preparation?.members.find(matches)?.configuration
    );
  }
  private checkpointSource(
    row: TeamLaunchRecord,
    member: ExpectedLaunchMember,
    binding: RuntimeMemberBinding,
    reference: string
  ): NonNullable<TeamRuntimeSelection['checkpointSource']> {
    try {
      this.validateFull(row);
      const restore = member.restore;
      if (!restore || restore.reference !== reference || !/^cp1-[a-f0-9]{64}$/.test(reference))
        throw new Error();
      const matches = (row.restorations ?? []).filter(
        (item) =>
          item.commandId === restore.commandId &&
          item.member.memberId === member.memberId &&
          item.member.restore?.reference === reference &&
          runtimeDigest(item.member.binding) === runtimeDigest(binding)
      );
      if (
        matches.length !== 1 ||
        runtimeDigest(matches[0]!.member.restore) !== runtimeDigest(restore)
      )
        throw new Error();
      const selected = matches[0]!.member;
      if (
        !sameProfileDigestPair(
          selected.baseConfigurationDigest,
          selected.baseConfigurationIdentity,
          member.baseConfigurationDigest,
          member.baseConfigurationIdentity
        ) ||
        !sameProfileDigestPair(
          selected.configurationDigest,
          selected.configurationIdentity,
          member.configurationDigest,
          member.configurationIdentity
        )
      )
        throw new Error();
      const sourceBinding = normalizeBinding(restore.sourceBinding);
      const attempts = row.members.find((item) => item.memberId === member.memberId)!.attempts;
      const attemptOf = (commandId: string) => {
        const index = attempts.findIndex(
          (item) => item.attemptId === 'restore-' + runtimeDigest(commandId)
        );
        if (index < 1) throw new Error();
        this.validateHistoricalAttempt(attempts[index]!);
        return index;
      };
      let targetIndex = attemptOf(restore.commandId);
      if (matches[0]!.replaces) {
        // A return follows the failed change; the checkpoint source is that change's predecessor.
        const failed = replacedRestoration(row.restorations!, matches[0]!);
        const failedIndex = failed ? attemptOf(failed.commandId) : targetIndex;
        if (failedIndex >= targetIndex) throw new Error();
        targetIndex = failedIndex;
      }
      // selectRestore appends the target and its row atomically. Its immediate predecessor
      // was the source's current attempt; a shared Host nonce alone is not that proof.
      let sourceIndex = targetIndex - 1;
      let source = attempts[sourceIndex]!;
      for (let traversed = 0; traversed < attempts.length; traversed++) {
        this.validateHistoricalAttempt(source);
        const skips = (row.memberActions ?? []).filter(
          (action) =>
            action.phase === 'selected' &&
            action.input.action === 'skip' &&
            action.input.memberId === member.memberId &&
            source.attemptId === 'action-' + runtimeDigest(action.input.commandId)
        );
        if (!skips.length) break;
        if (
          skips.length !== 1 ||
          source.claimed ||
          runtimeDigest(skips[0]!.source.binding) !== runtimeDigest(sourceBinding) ||
          runtimeDigest(skips[0]!.selected.binding) !== runtimeDigest(sourceBinding)
        )
          throw new Error();
        const previous = attempts.findIndex((item) => item.attemptId === skips[0]!.sourceAttemptId);
        if (previous < 0 || previous >= sourceIndex) throw new Error();
        sourceIndex = previous;
        source = attempts[sourceIndex]!;
      }
      if (!source.claimed || source.noAllocation || !source.hostIncarnation) throw new Error();
      // Reuse original effective digests only where the retained journal actually stored them.
      const selections = [
        ...(row.restorations ?? []).map((item) => item.member),
        ...(row.memberActions ?? []).flatMap((item) => [item.source, item.selected]),
        ...(row.nativeAdditions ?? []).map((item) => item.member),
        ...(row.liveMembership ?? []).flatMap((item) =>
          [item.intent.source, item.selected].filter(
            (value): value is ExpectedLaunchMember => value != null
          )
        ),
      ].filter(
        (item) =>
          item.memberId === member.memberId &&
          runtimeDigest(item.binding) === runtimeDigest(sourceBinding)
      );
      const revision =
        matches[0]!.configuration === undefined
          ? selected.configRevision
          : matches[0]!.source!.configRevision;
      if (
        selections.some(
          (item) =>
            !validProfileDigestPairs(item) ||
            !sameProfileDigestPair(
              item.baseConfigurationDigest,
              item.baseConfigurationIdentity,
              selected.baseConfigurationDigest,
              selected.baseConfigurationIdentity
            ) ||
            item.configRevision !== revision ||
            !/^[a-f0-9]{64}$/.test(item.configurationDigest ?? '') ||
            !Number.isSafeInteger(item.runtimeGeneration) ||
            item.runtimeGeneration! < 0
        )
      )
        throw new Error();
      const generations = new Set(selections.map((item) => item.runtimeGeneration!));
      if (
        generations.size > 1 ||
        selections.some(
          (item) =>
            !sameProfileDigestPair(
              item.configurationDigest,
              item.configurationIdentity,
              selections[0]!.configurationDigest,
              selections[0]!.configurationIdentity
            )
        )
      )
        throw new Error();
      const prepared = row.preparation?.members.find(
        (item) =>
          item.memberId === member.memberId &&
          sameProfileDigestPair(
            item.baseConfigurationDigest,
            item.baseConfigurationIdentity,
            selected.baseConfigurationDigest,
            selected.baseConfigurationIdentity
          ) &&
          item.configRevision === revision
      );
      const effective = selections[0] ?? prepared,
        configurationDigest = effective?.configurationDigest;
      if (configurationDigest === null) throw new Error();
      const generation = selections[0]?.runtimeGeneration;
      return {
        commandId: restore.commandId,
        reference,
        sourceBinding,
        attemptId: source.attemptId,
        hostIncarnation: source.hostIncarnation,
        baseConfigurationDigest: selected.baseConfigurationDigest!,
        ...(selected.baseConfigurationIdentity
          ? { baseConfigurationIdentity: selected.baseConfigurationIdentity }
          : {}),
        ...(configurationDigest === undefined ? {} : { configurationDigest }),
        ...(effective?.configurationIdentity
          ? { configurationIdentity: effective.configurationIdentity }
          : {}),
        ...(generation === undefined ? {} : { generation }),
      };
    } catch {
      throw new TeamOwnerError('hold');
    }
  }
  private validateHistoricalAttempt(attempt: LaunchAttempt): void {
    if (
      !attempt ||
      typeof attempt.attemptId !== 'string' ||
      !attempt.attemptId ||
      attempt.attemptId.length > 256 ||
      typeof attempt.hostIncarnation !== 'string' ||
      !attempt.hostIncarnation ||
      attempt.hostIncarnation.length > 256 ||
      ![
        'not-started',
        'pending-bootstrap',
        'pending-human',
        'ready',
        'failed',
        'unknown',
        'skipped',
      ].includes(attempt.status) ||
      [
        'claimed',
        'nativeReady',
        'contextApplied',
        'everReady',
        'usable',
        'controlAvailable',
        'noAllocation',
      ].some((key) => typeof attempt[key as 'claimed'] !== 'boolean') ||
      !Number.isSafeInteger(attempt.startedAtMs) ||
      attempt.startedAtMs < 0 ||
      !Number.isSafeInteger(attempt.deadlineMs) ||
      attempt.deadlineMs < attempt.startedAtMs ||
      attempt.deadlineMs > 8_640_000_000_000_000 ||
      typeof attempt.reason !== 'string' ||
      attempt.reason.length > 128
    )
      throw new Error();
  }
  /** A revision this member left through a recorded model or effort Restore of the same base. */
  replacedRevision(initial: RuntimeMemberBinding, configRevision: string): boolean {
    const row = this.read(initial);
    const current = row?.definition.members.find((item) => item.memberId === initial.memberId);
    return (row?.restorations ?? []).some(
      (item) =>
        item.configuration !== undefined &&
        item.member.memberId === initial.memberId &&
        [item.source?.configRevision, item.member.configRevision].includes(configRevision) &&
        sameProfileDigestPair(
          item.member.baseConfigurationDigest,
          item.member.baseConfigurationIdentity,
          current?.baseConfigurationDigest,
          current?.baseConfigurationIdentity
        )
    );
  }
  retained(initial: RuntimeMemberBinding, binding: RuntimeMemberBinding): boolean {
    if (!this.sameMember(initial, binding)) return false;
    const row = this.read(initial);
    return (
      !!(row as ActionLaunchRecord | undefined)?.memberActions?.some(
        (a) => a.phase === 'selected' && runtimeDigest(a.source.binding) === runtimeDigest(binding)
      ) ||
      !!row?.restorations?.some(
        (item) =>
          item.member.memberId === initial.memberId &&
          // A return leaves two earlier generations: its checkpoint source and the failed change.
          [item.member.restore?.sourceBinding, item.replaces].some(
            (value) => value && runtimeDigest(value) === runtimeDigest(binding)
          )
      ) ||
      !!row?.liveMembership?.some(
        (item) =>
          ['selected', 'removed', 'compensated'].includes(item.phase) &&
          [item.intent.source?.binding, item.selected?.binding].some(
            (value) =>
              value != null &&
              runtimeDigest(normalizeBinding(value)) === runtimeDigest(normalizeBinding(binding))
          )
      )
    );
  }
}
