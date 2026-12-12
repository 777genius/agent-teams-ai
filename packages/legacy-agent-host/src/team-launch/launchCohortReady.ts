import { z } from 'zod';
import { runtimeDigest as digest } from '../runtime/identity.js';
import { TeamLaunchError } from './contracts.js';
import { liveRosterOriginalDefinition } from './liveRosterMembership.js';
import { projectLaunchSummary } from './projectLaunchRestorations.js';
import type { TeamLaunchRecord } from './contracts.js';

const id = z.string().min(1).max(256).refine(value => !/[\0\r\n]/u.test(value));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const witnessSchema = z.object({ sourceDigest: hash, hostIncarnation: id,
  members: z.array(z.object({ memberId: id, attemptId: id, bindingDigest: hash,
    skipped: z.boolean() }).strict()).min(1).max(256),
}).strict();
export type LaunchCohortReady = z.infer<typeof witnessSchema>;
const sourceDigest = ({ definition }: TeamLaunchRecord) => digest({ launchId: definition.launchId,
  initialCaptureCommandId: definition.initialCaptureCommandId ?? null,
  rosterScope: definition.rosterScope ?? null, capture: definition.capture ?? null });
function originalMembers(record: TeamLaunchRecord) {
  const added = new Set((record.nativeAdditions ?? []).map(row => row.member.memberId));
  return liveRosterOriginalDefinition(record).members.filter(member => !added.has(member.memberId));
}

/** A retained fact belongs to one original cohort; later additions cannot erase that history. */
export function validateLaunchCohortReady(record: TeamLaunchRecord): void {
  if (record.cohortReady === undefined) return;
  const parsed = witnessSchema.safeParse(record.cohortReady);
  const fail = (): never => { throw new TeamLaunchError('hold', 'cohort-ready-record'); };
  if (!parsed.success) fail();
  const witness = parsed.data!, original = originalMembers(record);
  if (witness.sourceDigest !== sourceDigest(record) ||
      witness.members.length !== original.length ||
      new Set(witness.members.map(row => row.memberId)).size !== original.length ||
      !witness.members.some(row => !row.skipped)) fail();
  const selections = [...record.definition.members, ...original,
    ...(record.memberActions ?? []).flatMap(row => [row.source, row.selected]),
    ...(record.restorations ?? []).flatMap(({ member }) => [
      member,
      ...(member.restore ? [{ ...member, binding: member.restore.sourceBinding }] : []),
    ]),
    ...(record.liveMembership ?? []).flatMap(row => [row.intent.source, row.selected].filter(row => row != null))];
  for (const row of witness.members) {
    const attempt = record.members.find(member => member.memberId === row.memberId)
      ?.attempts.find(attempt => attempt.attemptId === row.attemptId);
    if (!original.some(member => member.memberId === row.memberId) || !attempt ||
        !selections.some(member => member.memberId === row.memberId && member.skipped === row.skipped &&
          digest(member.binding) === row.bindingDigest) ||
        (row.skipped ? attempt.status !== 'skipped' :
          attempt.everReady !== true || attempt.hostIncarnation !== witness.hostIncarnation)) fail();
  }
}

/** Called only by the existing refresh writer, after projection and inside its original store fence. */
export function retainLaunchCohortReady(
  current: TeamLaunchRecord, projected: TeamLaunchRecord, hostIncarnation: string
): void {
  if (current.cohortReady || digest(current.definition) !== digest(projected.definition)) return;
  const ids = new Set(originalMembers(projected).map(member => member.memberId));
  const cohort = { ...projected, members: projected.members.filter(member => ids.has(member.memberId)) };
  const attempt = (member: TeamLaunchRecord['members'][number]) =>
    member.attempts.find(row => row.attemptId === member.currentAttemptId)!;
  if (projectLaunchSummary(cohort, 0, attempt).status !== 'ready' || cohort.members.some(member =>
    current.members.find(row => row.memberId === member.memberId)?.currentAttemptId !== member.currentAttemptId ||
    attempt(member).status !== 'skipped' && attempt(member).hostIncarnation !== hostIncarnation)) return;
  current.cohortReady = { sourceDigest: sourceDigest(projected), hostIncarnation,
    members: cohort.members.map(member => {
      const selected = projected.definition.members.find(row => row.memberId === member.memberId)!;
      return { memberId: member.memberId, attemptId: member.currentAttemptId,
        bindingDigest: digest(selected.binding), skipped: selected.skipped };
    }) };
  validateLaunchCohortReady(current);
}
