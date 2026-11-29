import { captureReadinessPreparation, originalReadinessSubset } from '../adapters/providers/OpenCodeReadinessOrigin.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { canonicalManagementValue } from '../management/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { teamModelProbeMechanism, teamModelProbeEffort } from './teamLaunchModelProbe.js';
import { PreparedTeamModelIdentity } from './prepareTeamModelIdentity.js';
import { assertMemberModelReadinessFileHandoffsAvailable, prepareTeamModelReadiness } from './prepareTeamModelReadiness.js';
import type { captureNativeRestartReadiness, LocalModelReadinessAction, PreparedModelReadinessReference } from './prepareTeamModelReadiness.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
function held(): never { throw new ManagementCommandError('held'); }

/** One explicit action attachment in the existing launch record, before Stop or workspace awaits. */
export function captureActionModelReadiness(options: {
  management: TeamProbeManagement & ReadinessManagement;
  launch: Pick<TeamLaunchOwner, 'attachModelReadiness' | 'readModelReadinessAction'>;
  targets: readonly { entry: MemberEntry; profile: RuntimeMemberProfile; binding: RuntimeBinding }[];
  commandId: string; payload: unknown; actorDigest: string; readiness?: LocalModelReadinessAction;
  nativeSource?: Awaited<ReturnType<typeof captureNativeRestartReadiness>>;
  admittedAt?: number;
  captureProcessOrigin?(entry: MemberEntry): RuntimeSourceProcessOrigin | undefined;
  authorized?: <T>(operation: () => T) => T;
  assertCurrent(): void;
}) {
  const admittedAt = options.admittedAt ?? Date.now(), payload = structuredClone(options.payload), inputDigest = runtimeDigest(payload);
  const targets = options.targets.filter(row => row.profile.provider === 'opencode');
  if (!targets.length || targets.length > 256 || options.readiness && options.nativeSource) held();
  options.assertCurrent();
  const captured = targets.map(row => {
    const processOrigin = options.captureProcessOrigin?.(row.entry);
    return { ...row, profile: structuredClone(row.profile),
      binding: structuredClone(row.binding), sourceBinding: structuredClone(row.entry.binding),
      sourceProfile: runtimeDigest(row.entry.profile),
      ...(processOrigin ? { processOrigin: structuredClone(processOrigin) } : {}) };
  });
  const firstTeam = runtimeDigest(captured[0]!.entry.team.definition.binding);
  if (captured.some(row => runtimeDigest(row.entry.team.definition.binding) !== firstTeam ||
      options.launch.readModelReadinessAction(options.commandId, row.entry.profile.memberId))) held();
  const groups = new Map<string, typeof captured>();
  for (const target of captured) {
    if (target.profile.provider !== 'opencode') held();
    const profile = teamModelProbeMechanism(target.profile);
    const key = canonicalManagementValue({ mechanism: profile,
      providerId: target.profile.nativeOptions.providerId, model: target.profile.model,
      effort: teamModelProbeEffort(target.profile) });
    groups.set(key, [...(groups.get(key) ?? []), target]);
  }
  const groupCommand = (rows: typeof captured) => `action-probe-${runtimeDigest({
    commandId: options.commandId, team: firstTeam,
    members: rows.map(row => row.entry.profile.memberId),
  })}`;
  const firstCommand = groupCommand(groups.values().next().value!);
  const prepared = options.readiness ? captureReadinessPreparation(options.readiness.preparation, {
    kind: 'team', owner: options.readiness.owner,
    contextId: options.readiness.preparation.origin.contextId, commandId: options.commandId,
    selection: { handleId: options.readiness.handleId, scope: options.readiness.scope, payload },
    workspaces: captured.map(row => row.profile.cwd),
    targets: captured.map(row => ({ workspace: row.profile.cwd,
      providerId: row.profile.provider === 'opencode' ? row.profile.nativeOptions.providerId : '' })),
    anchorCommandId: firstCommand, original: options.management.probes.readPreparation(firstCommand), admittedAt,
  }) : undefined;
  if (!prepared && !options.nativeSource || options.nativeSource && captured.length !== 1) held();
  options.nativeSource?.assertCurrent();
  const cutoff = Math.min(prepared?.anchor.expiresAt ?? Infinity,
    ...captured.map(row => admittedAt + (teamModelProbeMechanism(row.profile).modelProbeTimeoutMs ?? 90000)));
  if (Date.now() >= cutoff) held();
  assertMemberModelReadinessFileHandoffsAvailable(captured.map(row => row.entry));
  for (const target of captured) options.launch.attachModelReadiness({ consumer: {
    memberId: target.entry.profile.memberId, actionId: options.commandId,
    actorDigest: options.actorDigest, inputDigest, binding: target.sourceBinding,
    baseConfigurationDigest: runtimeDigest(target.entry.baseProfile),
    configurationDigest: target.sourceProfile, configRevision: target.entry.profile.configRevision,
    cutoff, admissionOnly: true,
  } }, options.authorized);
  const current = () => {
    try {
      options.assertCurrent();
      options.nativeSource?.assertCurrent();
      return Date.now() < cutoff && captured.every(target => {
        const row = options.launch.readModelReadinessAction(options.commandId, target.entry.profile.memberId);
        return row?.admissionOnly === true && row.disposition === 'pending' && row.cutoff === cutoff &&
          row.actorDigest === options.actorDigest && row.inputDigest === inputDigest &&
          runtimeDigest(row.binding) === runtimeDigest(target.sourceBinding) &&
          runtimeDigest(target.entry.binding) === runtimeDigest(target.sourceBinding) &&
          (runtimeDigest(target.entry.profile) === target.sourceProfile ||
            runtimeDigest(target.entry.profile) === runtimeDigest(target.profile)) &&
          row.baseConfigurationDigest === runtimeDigest(target.entry.baseProfile);
      });
    } catch { return false; }
  };
  let invoked = false;
  return { cutoff, inputDigest, async prepare() {
    if (invoked || !current()) held();
    invoked = true;
    const references = new Map<string, PreparedModelReadinessReference>();
    for (const rows of groups.values()) {
      const target = rows[0]!, profile = target.profile;
      if (profile.provider !== 'opencode') held();
      const commandId = groupCommand(rows);
      const selection = { payload, targets: rows.map(row => ({ binding: row.binding })) };
      const identity = await PreparedTeamModelIdentity.prepare({
        purpose: 'team-model-context-v2', profiles: rows.map(row => row.profile),
        context: { commandId, selection, actor: options.actorDigest },
        identity: options.management.captureFingerprintIdentity(),
        assertCurrent: () => { if (!current()) held(); },
      });
      identity.assertCurrent();
      const context = identity.fingerprint;
      const selectionDigest = identity.fingerprint;
      const original = options.nativeSource?.original;
      const origin = prepared ? originalReadinessSubset(prepared.origin, profile.cwd, profile.nativeOptions.providerId)
        : original?.localModelReadinessOrigin;
      const anchor = prepared?.anchor ?? (origin && original?.localModelReadinessPreparation ? {
        ...original.localModelReadinessPreparation, commandId: options.commandId,
        selectionDigest, anchorCommandId: firstCommand, expiresAt: cutoff,
      } : undefined);
      if (origin && !anchor) held();
      const reference = await prepareTeamModelReadiness({ management: options.management, profile,
        commandId, context, cutoff, isCurrent: current,
        ...(target.processOrigin ? { processOrigin: target.processOrigin } : {}),
        ...(anchor && origin ? { prepared: { anchor: { ...anchor, expiresAt: cutoff }, origin } } : {}),
        scope: { schemaVersion: 1, kind: options.nativeSource ? 'native' : 'team',
          teamBindingDigest: firstTeam, actionDigest: runtimeDigest({ commandId: options.commandId,
            actor: options.actorDigest, inputDigest }), selectionDigest,
          sourceRevision: runtimeDigest(target.entry.team.capture ?? target.entry.team.definition),
          rosterRevision: object(payload) && typeof payload.rosterRevision === 'string'
            ? payload.rosterRevision : runtimeDigest(target.sourceBinding),
          workspace: profile.cwd, cutoff,
          destinationKeys: rows.map(row => runtimeDigest({ launchId: row.binding.runId, memberId: row.entry.profile.memberId })),
        } });
      for (const row of rows) references.set(row.entry.profile.memberId, reference);
    }
    if (!current()) held();
    return references;
  } };
}

