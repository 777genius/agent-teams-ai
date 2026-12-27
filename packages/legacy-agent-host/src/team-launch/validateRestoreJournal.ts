import { memberActionBlocksSelection, validateMemberSelectionChain } from './memberActions.js';
import type { ActionLaunchRecord } from './memberActions.js';
import { liveRosterHistoryFull } from './liveRosterMembership.js';
import { completeLaunchPublication } from './launchPreparation.js';
import { restoreChangesRecipe, restorePredecessor, validRestoreRecipe } from './restoreRecipe.js';
import type { RestoreRecipe } from './restoreRecipe.js';
import {
  normalizeBinding,
  runtimeDigest,
} from '../runtime/identity.js';
import { unsentRuntimeInput } from '../runtime/settledRuntimeInput.js';
import { TeamLaunchError } from './contracts.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import type {
  ExpectedLaunchMember,
  LaunchAttempt,
  LaunchRestoration,
  TeamLaunchOptions,
  TeamLaunchRecord,
} from './contracts.js';

/** New records bind their actual original descriptor; an absent field retains the old wire form. */
export function restoreSelectionFingerprint(memberId: string, reference: string,
  source?: ExpectedLaunchMember, recipe: RestoreRecipe = {}): string {
  return runtimeDigest({ memberId, reference, ...(source === undefined ? {} : { source }),
    ...(recipe.configuration === undefined ? {} : { configuration: recipe.configuration }),
    ...(recipe.replaces === undefined ? {} : { replaces: recipe.replaces }) });
}

function validateRestoreSource(record: TeamLaunchRecord,
  row: NonNullable<TeamLaunchRecord['restorations']>[number]): void {
  if (!Object.hasOwn(row, 'source')) {
    if (restoreChangesRecipe(row)) throw new Error();
    return;
  }
  const source = row.source, next = row.member, restore = next.restore;
  if (!source || !restore || !source.binding || source.memberId !== next.memberId ||
      runtimeDigest(normalizeBinding(source.binding)) !== runtimeDigest(normalizeBinding(restorePredecessor(row)!)) ||
      source.binding.memberId !== source.memberId || typeof source.skipped !== 'boolean' ||
      !Number.isSafeInteger(source.runtimeGeneration) || source.runtimeGeneration! < 0 ||
      source.runtimeGeneration! >= next.runtimeGeneration! ||
      !/^[a-f0-9]{64}$/.test(source.configurationDigest ?? '') ||
      !/^[a-f0-9]{64}$/.test(source.contextDigest ?? '') ||
      typeof source.configRevision !== 'string' || !source.configRevision || source.configRevision.length > 256 ||
      !Number.isSafeInteger(source.timeoutMs) || source.timeoutMs < 1 || source.timeoutMs > 300000 ||
      !validProfileDigestPairs(source) ||
      !sameProfileDigestPair(next.baseConfigurationDigest, next.baseConfigurationIdentity,
        source.baseConfigurationDigest ?? source.configurationDigest,
        source.baseConfigurationDigest === undefined ? source.configurationIdentity : source.baseConfigurationIdentity) ||
      source.contextDigest !== next.contextDigest || source.timeoutMs !== next.timeoutMs ||
      !validRestoreRecipe(record.restorations ?? [], row)) throw new Error();
  const attempts = record.members.find(member => member.memberId === next.memberId)?.attempts ?? [];
  const target = attempts.findIndex(attempt => attempt.attemptId === `restore-${runtimeDigest(row.commandId)}`);
  if (target < 1) throw new Error();
  const selections = [
    ...(record.restorations ?? []).map(value => ({
      attempt: `restore-${runtimeDigest(value.commandId)}`, member: value.member })),
    ...(record.memberActions ?? []).filter(value => value.phase === 'selected').map(value => ({
      attempt: `action-${runtimeDigest(value.input.commandId)}`, member: value.selected })),
    ...(record.liveMembership ?? []).filter(value => value.selected !== undefined &&
      ['selected', 'removed', 'compensated'].includes(value.phase)).map(value => ({
      attempt: `live-${runtimeDigest(value.intent.commandId)}`, member: value.selected })),
    ...(record.nativeAdditions ?? []).map(value => ({
      attempt: `native-add-${runtimeDigest({ commandId: value.commandId, memberId: value.member.memberId })}`,
      member: value.member })),
  ];
  // Attempts order the actual predecessor, including same-binding Skip and intervening retries.
  for (let index = target - 1; index >= 0; index--) {
    const prior = selections.filter(value => value.attempt === attempts[index]!.attemptId);
    if (prior.length > 1 || prior.length === 1 && runtimeDigest(prior[0]!.member) !== runtimeDigest(source))
      throw new Error();
    if (prior.length) break;
  }
}

/** Checkpoint-specific atoms: identity, source generation and the plain Restore chain. */
function validateRestoreRows(rows: readonly LaunchRestoration[], members: readonly ExpectedLaunchMember[]): void {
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
      row.fingerprint !== restoreSelectionFingerprint(next.memberId, restore.reference, row.source, row)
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
      (runtimeDigest(prior.binding) !== runtimeDigest(restorePredecessor(row)) ||
        next.runtimeGeneration! <= prior.runtimeGeneration! ||
        !sameProfileDigestPair(next.baseConfigurationDigest, next.baseConfigurationIdentity,
          prior.baseConfigurationDigest, prior.baseConfigurationIdentity) ||
        next.contextDigest !== prior.contextDigest ||
        (!restoreChangesRecipe(row) && next.configRevision !== prior.configRevision) ||
        next.timeoutMs !== prior.timeoutMs)
    )
      throw new Error();
    commands.add(row.commandId);
    latest.set(next.memberId, next);
  }
  for (const [memberId, selected] of latest) {
    const current = members.find((member) => member.memberId === memberId);
    if (!current || runtimeDigest(current) !== runtimeDigest(selected)) throw new Error();
  }
  for (const current of members)
    if (current.restore && !latest.has(current.memberId)) throw new Error();
}

/** The same durable selection authorizes current delivery and historical reads. */
export function validateRestoreJournal(record: TeamLaunchRecord): void {
  try {
    const rows = record.restorations ?? [];
    if (!Array.isArray(rows) || rows.length > 64) throw new Error();
    for (const row of rows) validateRestoreSource(record, row);
    const actions = (record as ActionLaunchRecord).memberActions;
    if (actions !== undefined || record.liveMembership !== undefined) {
      validateMemberSelectionChain(record as ActionLaunchRecord);
      const commands = new Set((actions ?? []).map((a) => a.input.commandId));
      for (const row of rows) {
        if (commands.has(row.commandId)) throw new Error();
        commands.add(row.commandId);
        // The atom validator still owns every checkpoint-specific invariant.
        // The combined validator owns ordering/current selection across fresh and restore edges.
        validateRestoreRows([row], [row.member]);
      }
      return;
    }
    validateRestoreRows(rows, record.definition.members);
  } catch {
    throw new TeamLaunchError('hold', 'restore-journal-corrupt');
  }
}

/** The existing restore publication retains Runtime observations outside the Team fence. */
export function publishRestoreSelection(options: {
  input: { commandId: string; member: ExpectedLaunchMember } & RestoreRecipe;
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
  const recipe: RestoreRecipe = structuredClone({
    ...(input.configuration === undefined ? {} : { configuration: input.configuration }),
    ...(input.replaces === undefined ? {} : { replaces: normalizeBinding(input.replaces) }),
  });
  const predecessor = recipe.replaces ?? restore.sourceBinding;
  let unopened = false;
  const known = options.readSelection(input.commandId, next.memberId, restore.reference);
  if (!known) {
    // Runtime observations take its own fence outside Team's authority lock.
    // No await intervenes; allocation revalidates the same source after publication.
    const { record: observed, attached } = options.runtime.read(next.memberId);
    unopened = recipe.replaces !== undefined && !observed && !attached;
    if (!unopened && (observed?.phase !== 'closed' || observed.custody !== 'released' ||
        recipe.replaces && (attached ||
          runtimeDigest(normalizeBinding(observed.binding)) !== runtimeDigest(recipe.replaces))))
      throw new TeamLaunchError('hold', 'restore-source-custody');
    // Returning to the earlier checkpoint would silently drop any work the change has done.
    if (recipe.replaces && observed && !observed.inputs.every(unsentRuntimeInput))
      throw new TeamLaunchError('conflict', 'restore-source-worked');
    options.verifySource();
  }
  return options.authorized('control', () => {
    const record = options.load();
    const previous = record.restorations?.find(item => item.commandId === input.commandId);
    if (previous) {
      if (previous.fingerprint !== restoreSelectionFingerprint(next.memberId, restore.reference, previous.source, recipe))
        throw new TeamLaunchError('conflict', 'restore-command');
      completeLaunchPublication(options.onPublished, false);
      return structuredClone(previous.member);
    }
    if (memberActionBlocksSelection(record, next.memberId))
      throw new TeamLaunchError('hold', 'member-action-unresolved');
    // A Stop that closed this request after it was written: nothing may be selected or started.
    if (record.resumePreparations?.some(group => group.members.some(row => row.commandId === input.commandId && row.refused)))
      throw new TeamLaunchError('hold', 'restore-stopped');
    const source = record.definition.members.find(item => item.memberId === next.memberId);
    const member = record.members.find(item => item.memberId === next.memberId);
    if (
      !source?.binding || !member || !next.binding || next.skipped ||
      runtimeDigest(source.binding) !== runtimeDigest(predecessor) ||
      source.binding.generation === next.binding.generation ||
      ['backendId', 'teamId', 'runId', 'memberId'].some(
        key => source.binding![key as 'memberId'] !== next.binding![key as 'memberId']
      ) ||
      next.contextDigest !== source.contextDigest || next.timeoutMs !== source.timeoutMs || !next.configurationDigest ||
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
    // A replaced generation without a Runtime record must also have no claim in this journal.
    if (unopened && member.attempts.find(item => item.attemptId === member.currentAttemptId)?.claimed !== false)
      throw new TeamLaunchError('hold', 'restore-source-custody');
    const original = structuredClone(source), published = { ...source, ...next };
    const row: LaunchRestoration = { commandId: input.commandId,
      fingerprint: restoreSelectionFingerprint(next.memberId, restore.reference, original, recipe),
      member: published, source: original, ...recipe };
    if (!validRestoreRecipe(record.restorations ?? [], row))
      throw new TeamLaunchError('conflict', 'restore-binding');
    record.definition.members[record.definition.members.indexOf(source)] = published;
    record.definition.rosterRevision = runtimeDigest({
      scope: record.definition.rosterScope ?? record.definition.launchId,
      members: record.definition.members,
    });
    record.fingerprint = runtimeDigest(record.definition);
    member.currentAttemptId = `restore-${runtimeDigest(input.commandId)}`;
    member.attempts.push(options.initial(next, member.currentAttemptId));
    record.restorations ??= [];
    record.restorations.push(row);
    options.commit(record); // Durable selection precedes adoption and Runtime opening.
    completeLaunchPublication(options.onPublished, true);
    return structuredClone(published);
  });
}
