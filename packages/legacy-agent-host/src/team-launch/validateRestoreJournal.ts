import { memberActionBlocksSelection, validateMemberSelectionChain } from './memberActions.js';
import type { ActionLaunchRecord } from './memberActions.js';
import { liveRosterHistoryFull } from './liveRosterMembership.js';
import { completeLaunchPublication } from './launchPreparation.js';
import {
  normalizeBinding,
  runtimeDigest,
} from '../runtime/identity.js';
import { TeamLaunchError } from './contracts.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import type {
  ExpectedLaunchMember,
  LaunchAttempt,
  TeamLaunchOptions,
  TeamLaunchRecord,
} from './contracts.js';

/** The same durable selection authorizes current delivery and historical reads. */
export function validateRestoreJournal(record: TeamLaunchRecord): void {
  try {
    const actions = (record as ActionLaunchRecord).memberActions;
    if (actions !== undefined || record.liveMembership !== undefined) {
      validateMemberSelectionChain(record as ActionLaunchRecord);
      const rows = record.restorations ?? [];
      if (!Array.isArray(rows) || rows.length > 64) throw new Error();
      const commands = new Set((actions ?? []).map((a) => a.input.commandId));
      for (const row of rows) {
        if (commands.has(row.commandId)) throw new Error();
        commands.add(row.commandId);
        // The legacy atom validator still owns every checkpoint-specific invariant.
        // The combined validator owns ordering/current selection across fresh and restore edges.
        const { memberActions: _actions, liveMembership: _live, ...legacy } = record as ActionLaunchRecord;
        validateRestoreJournal({
          ...legacy,
          definition: { ...legacy.definition, members: [row.member] },
          restorations: [row],
        });
      }
      return;
    }
    const rows = record.restorations ?? [];
    if (!Array.isArray(rows) || rows.length > 64) throw new Error();
    const commands = new Set<string>();
    const latest = new Map<string, ExpectedLaunchMember>();
    for (const row of rows) {
      const next = row.member,
        restore = next.restore;
      if (
        typeof row.commandId !== 'string' ||
        !row.commandId ||
        row.commandId.length > 256 ||
        commands.has(row.commandId) ||
        !restore ||
        restore.commandId !== row.commandId ||
        !/^cp1-[a-f0-9]{64}$/.test(restore.reference) ||
        !next.binding ||
        !Number.isSafeInteger(next.runtimeGeneration) ||
        next.runtimeGeneration! < 1 ||
        !/^[a-f0-9]{64}$/.test(next.configurationDigest ?? '') ||
        !/^[a-f0-9]{64}$/.test(next.baseConfigurationDigest ?? '') ||
        !validProfileDigestPairs(next) ||
        row.fingerprint !== runtimeDigest({ memberId: next.memberId, reference: restore.reference })
      )
        throw new Error();
      const source = normalizeBinding(restore.sourceBinding),
        target = normalizeBinding(next.binding);
      if (
        source.generation === target.generation ||
        target.memberId !== next.memberId ||
        ['backendId', 'teamId', 'runId', 'memberId'].some(
          (key) => source[key as 'memberId'] !== target[key as 'memberId']
        )
      )
        throw new Error();
      const prior = latest.get(next.memberId);
      if (
        prior &&
        (runtimeDigest(prior.binding) !== runtimeDigest(restore.sourceBinding) ||
          next.runtimeGeneration! <= prior.runtimeGeneration! ||
          !sameProfileDigestPair(next.baseConfigurationDigest, next.baseConfigurationIdentity,
            prior.baseConfigurationDigest, prior.baseConfigurationIdentity) ||
          next.contextDigest !== prior.contextDigest ||
          next.configRevision !== prior.configRevision ||
          next.timeoutMs !== prior.timeoutMs)
      )
        throw new Error();
      commands.add(row.commandId);
      latest.set(next.memberId, next);
    }
    for (const [memberId, selected] of latest) {
      const current = record.definition.members.find((member) => member.memberId === memberId);
      if (!current || runtimeDigest(current) !== runtimeDigest(selected)) throw new Error();
    }
    for (const current of record.definition.members)
      if (current.restore && !latest.has(current.memberId)) throw new Error();
  } catch {
    throw new TeamLaunchError('hold', 'restore-journal-corrupt');
  }
}

/** The existing restore publication retains Runtime observations outside the Team fence. */
export function publishRestoreSelection(options: {
  input: { commandId: string; member: ExpectedLaunchMember };
  verifySource(): void;
  onPublished?: ((created: boolean) => void) | undefined;
  runtime: TeamLaunchOptions['runtime'];
  authorized: TeamLaunchOptions['authorized'];
  readSelection(commandId: string, memberId: string, reference: string): ExpectedLaunchMember | undefined;
  load(): TeamLaunchRecord;
  commit(record: TeamLaunchRecord): void;
  initial(member: ExpectedLaunchMember, attemptId: string): LaunchAttempt;
}): ExpectedLaunchMember {
  const { input } = options, next = structuredClone(input.member), restore = next.restore;
  if (!restore || restore.commandId !== input.commandId || !/^cp1-[a-f0-9]{64}$/.test(restore.reference))
    throw new TeamLaunchError('invalid', 'restore-selection');
  const known = options.readSelection(input.commandId, next.memberId, restore.reference);
  if (!known) {
    // Runtime observations take its own fence outside Team's authority lock.
    // No await intervenes; allocation revalidates the same source after publication.
    const observed = options.runtime.read(next.memberId).record;
    if (observed?.phase !== 'closed' || observed.custody !== 'released')
      throw new TeamLaunchError('hold', 'restore-source-custody');
    options.verifySource();
  }
  return options.authorized('control', () => {
    const record = options.load(), fingerprint = runtimeDigest({
      memberId: next.memberId, reference: restore.reference,
    });
    const previous = record.restorations?.find(item => item.commandId === input.commandId);
    if (previous) {
      if (previous.fingerprint !== fingerprint)
        throw new TeamLaunchError('conflict', 'restore-command');
      completeLaunchPublication(options.onPublished, false);
      return structuredClone(previous.member);
    }
    if (memberActionBlocksSelection(record, next.memberId))
      throw new TeamLaunchError('hold', 'member-action-unresolved');
    const source = record.definition.members.find(item => item.memberId === next.memberId);
    const member = record.members.find(item => item.memberId === next.memberId);
    if (
      !source?.binding || !member || !next.binding || next.skipped ||
      runtimeDigest(source.binding) !== runtimeDigest(restore.sourceBinding) ||
      source.binding.generation === next.binding.generation ||
      ['backendId', 'teamId', 'runId', 'memberId'].some(
        key => source.binding![key as 'memberId'] !== next.binding![key as 'memberId']
      ) ||
      next.contextDigest !== source.contextDigest || next.configRevision !== source.configRevision ||
      next.timeoutMs !== source.timeoutMs || !next.configurationDigest ||
      !validProfileDigestPairs(source) || !validProfileDigestPairs(next) ||
      !sameProfileDigestPair(next.baseConfigurationDigest, next.baseConfigurationIdentity,
        source.baseConfigurationDigest ?? source.configurationDigest,
        source.baseConfigurationDigest === undefined ? source.configurationIdentity : source.baseConfigurationIdentity) ||
      !Number.isSafeInteger(next.runtimeGeneration) ||
      next.runtimeGeneration! <= (source.runtimeGeneration ?? -1) ||
      (record.restorations?.length ?? 0) >= 64 || liveRosterHistoryFull(record) ||
      member.attempts.length >= 65
    ) throw new TeamLaunchError('conflict', 'restore-binding');
    // Existing Runtime digests preserve JSON field order. Keep the original
    // descriptor shape so a reopened captured composition hashes identically.
    const published = { ...source, ...next };
    record.definition.members[record.definition.members.indexOf(source)] = published;
    record.definition.rosterRevision = runtimeDigest({
      scope: record.definition.rosterScope ?? record.definition.launchId,
      members: record.definition.members,
    });
    record.fingerprint = runtimeDigest(record.definition);
    member.currentAttemptId = `restore-${runtimeDigest(input.commandId)}`;
    member.attempts.push(options.initial(next, member.currentAttemptId));
    record.restorations ??= [];
    record.restorations.push({ commandId: input.commandId, fingerprint, member: published });
    options.commit(record); // Durable selection precedes adoption and Runtime opening.
    completeLaunchPublication(options.onPublished, true);
    return structuredClone(published);
  });
}
