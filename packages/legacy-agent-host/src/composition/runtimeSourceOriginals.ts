import { runtimeSourceOriginalsInputSchema, runtimeSourceOriginalsViewSchema } from './runtimeSourceOriginalsSchema.js';
import type { RuntimeSourceOriginalsInput, RuntimeSourceOriginalsView } from './runtimeSourceOriginalsSchema.js';
import { isDeepStrictEqual } from 'node:util';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding } from '../runtime/identity.js';
import { liveRosterMemberBlocked } from '../team-launch/liveRosterMembership.js';
import { readRuntimeCaptureRecord } from './retainedRuntimeCapture.js';
import { resolveRuntimeControlEntry, selectRuntimeObservation } from './resolveRuntimeControlEntry.js';
import type { HostedTeam, RuntimeMemberObservation } from './MemberEntry.js';
import type { RuntimeBinding } from '../runtime/contracts.js';

const held = (): never => { throw new RuntimeOwnerError('hold'); };

/** This reads existing original metadata only; it never qualifies profiles, reads Header or allocates. */
export function readRuntimeSourceOriginals(options: {
  teamId: string;
  principalId: string;
  storageRoot: string;
  input: RuntimeSourceOriginalsInput;
  readObservations(teamId: string, launchId?: string): readonly RuntimeMemberObservation[];
  readActiveTeam(teamId: string): HostedTeam | undefined;
  assertCurrent(): void;
}): RuntimeSourceOriginalsView {
  const input = runtimeSourceOriginalsInputSchema.parse(structuredClone(options.input));
  options.assertCurrent();
  const observations = options.readObservations(options.teamId,
    input.kind === 'launch' ? input.launchId : undefined);
  const close = () => {
    options.assertCurrent();
    for (const row of observations) row.assertOriginal();
  };
  close();
  const project = (binding: RuntimeBinding) => {
    const original = selectRuntimeObservation(observations, binding);
    const aliases = observations.filter(row => isDeepStrictEqual(row.binding, binding));
    let selected: ReturnType<NonNullable<RuntimeMemberObservation['readSourceOriginal']>> | undefined;
    for (let index = 0; index < aliases.length; index++) {
      const row = aliases[index]!;
      if (!row.readSourceOriginal) held();
      row.assertOriginal();
      const reference = row.readSourceOriginal!();
      if (index && !isDeepStrictEqual(reference, selected)) held();
      selected = reference;
      row.assertOriginal();
    }
    close();
    const source = selected ?? held();
    return { memberId: original.profile.memberId, generation: original.binding.generation,
      provider: original.profile.provider, source: source.reference ? { ...source.reference } : null, sourceProjectPath: source.projectPath };
  };
  if (input.kind === 'member') {
    const team = options.readActiveTeam(options.teamId);
    const original = resolveRuntimeControlEntry({ entries: observations, capturedTeam: team,
      teamId: options.teamId, operation: input.operation, parsed: input,
      principalId: options.principalId, assertWriter: options.assertCurrent });
    const row = project(original.binding);
    close();
    if (input.expectedGeneration === undefined && options.readActiveTeam(options.teamId) !== team) held();
    const rosterRevision = original.team.owner.withLaunchAuthority(options.principalId, 'read', () => original.team.connection.readRoster().revision);
    close();
    return runtimeSourceOriginalsViewSchema.parse({ launchId: original.binding.runId, rosterRevision, rows: [row] });
  }
  if (input.memberIds && new Set(input.memberIds).size !== input.memberIds.length) held();
  const team = observations[0]?.team ?? held();
  if (observations.some(row => row.binding.runId !== input.launchId || row.team.owner !== team.owner)) held();
  const store = new TeamOwnerStore(options.storageRoot, team.definition.binding.teamName, { createNamespace: false });
  const read = () => team.owner.withLaunchAuthority(options.principalId, 'read', (_revision, original) =>
    readRuntimeCaptureRecord({ directory: store.directory, read: original.read }, input.launchId) ?? held());
  const record = read();
  const members = record.members.filter(row => !liveRosterMemberBlocked(record, row.memberId))
    .filter(row => !input.memberIds || input.memberIds.includes(row.memberId));
  if (!members.length || (input.memberIds && members.length !== input.memberIds.length)) held();
  const rows = members.map(member => {
    const expected = record.definition.members.find(row => row.memberId === member.memberId);
    const binding = expected?.binding ?? held();
    return project(normalizeBinding(binding));
  });
  close();
  if (!isDeepStrictEqual(read(), record)) held();
  close();
  return runtimeSourceOriginalsViewSchema.parse({ launchId: input.launchId,
    rosterRevision: record.definition.rosterRevision, rows });
}
