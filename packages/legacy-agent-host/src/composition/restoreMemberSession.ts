import { memberInitialInstructions } from './TeamLaunchComposition.js';
import { initialContextDigest } from '../team-launch/context.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import { adoptMemberProfiles, prepareMemberProfile, readMemberProfileOriginal, readMemberProfilePairs } from './createMemberEntry.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import { attachCheckpointModelReadiness } from './prepareTeamModelReadiness.js';
import type { captureRuntimeControlAuthority } from './runtimeControlAuthority.js';

interface RestoreOptions {
  entry: MemberEntry;
  runtime: RuntimeOwner;
  launch: TeamLaunchOwner;
  commandId: string;
  reference: string;
  expectedGeneration: string;
  assertAuthority?: ReturnType<typeof captureRuntimeControlAuthority> | undefined;
  rekey(previous: RuntimeBinding, entry: MemberEntry): void;
}
interface RestoreResult {
  binding: RuntimeBinding;
  record: RuntimeSessionRecord | undefined;
}

// Only a same-incarnation continuation barrier. Durable command identity and
// selection remain in the launch record; Runtime alone claims native allocation.
const flights = new WeakMap<
  MemberEntry,
  { fingerprint: string; pending: Promise<RestoreResult> }
>();

/** Explicit selected resume. The launch publication is the sole active-binding registry. */
export function restoreMemberSession(options: RestoreOptions): Promise<RestoreResult> {
  const fingerprint = runtimeDigest({
    commandId: options.commandId,
    reference: options.reference,
    expectedGeneration: options.expectedGeneration,
  });
  const current = flights.get(options.entry);
  if (current)
    return current.fingerprint === fingerprint
      ? current.pending
      : Promise.reject(new RuntimeOwnerError('conflict'));
  const captured = { ...options };
  const pending = Promise.resolve().then(() => restoreSelectedMember(captured));
  flights.set(options.entry, { fingerprint, pending });
  const clear = () => {
    if (flights.get(options.entry)?.pending === pending) flights.delete(options.entry);
  };
  void pending.then(clear, clear);
  return pending;
}

async function restoreSelectedMember(options: RestoreOptions): Promise<RestoreResult> {
  const { entry, runtime, launch, commandId, reference } = options;
  options.assertAuthority?.();
  const known = launch.restoreSelection(commandId, entry.profile.memberId, reference);
  if (known) {
    if (!known.binding) throw new RuntimeOwnerError('hold');
    if (known.restore?.sourceBinding.generation !== options.expectedGeneration)
      throw new RuntimeOwnerError('conflict');
    if (runtimeDigest(known.binding) === runtimeDigest(entry.binding)) {
      attachCheckpointModelReadiness(launch, entry, commandId, () => options.assertAuthority?.());
      const opening = launch.startMember(entry.profile.memberId, options.assertAuthority);
      if (opening) await opening;
    }
    return { binding: known.binding, record: runtime.readSession(known.binding).record };
  }
  const sourceBinding = structuredClone(entry.binding), sourceProfile = structuredClone(entry.profile);
  if (sourceBinding.generation !== options.expectedGeneration)
    throw new RuntimeOwnerError('conflict');
  const source = runtime.readSession(sourceBinding);
  if (source.record?.phase !== 'closed' || source.record.custody !== 'released' || source.attached)
    throw new RuntimeOwnerError('hold');
  const { configurationDigest, configurationIdentity } = readMemberProfilePairs(entry);
  const policy = entry.profile.provider === 'opencode' ? launch.readModelReadinessSource({
    binding: sourceBinding, configRevision: entry.profile.configRevision,
    configurationDigest, ...(configurationIdentity ? { configurationIdentity } : {}),
  })?.reference : undefined;
  launch.retireModelReadiness(entry.profile.memberId);
  // Retire only this exact already-stopped capture. A failed cleanup cannot select a new generation.
  if (entry.provider && !(await entry.provider.cleanup())) throw new RuntimeOwnerError('hold');
  entry.endpoint?.revoke();
  await entry.endpoint?.close();
  options.assertAuthority?.();
  const generation = entry.profile.generation + 1;
  if (!Number.isSafeInteger(generation)) throw new RuntimeOwnerError('hold');
  const profile = { ...structuredClone(entry.profile), generation };
  const binding = {
    ...sourceBinding,
    generation: `restore-${runtimeDigest({ commandId, reference, sourceBinding })}`,
  };
  const current = () => {
    options.assertAuthority?.();
    const observed = runtime.readSession(sourceBinding);
    if (!managementValuesEqual(entry.profile, sourceProfile) ||
        !managementValuesEqual(entry.binding, sourceBinding) ||
        observed.record?.phase !== 'closed' || observed.record.custody !== 'released' || observed.attached ||
        launch.restoreSelection(commandId, entry.profile.memberId, reference) !== undefined)
      throw new RuntimeOwnerError('hold');
  };
  const change = await prepareMemberProfile({ entry, profile, binding,
    assertPreparationCurrent: current, readOriginal: () => readMemberProfileOriginal(entry) });
  current();
  const config = change.config;
  const selected = entry.team.definition.members.find(
    (member) => member.memberId === profile.memberId
  )!;
  const restore = { commandId, reference, sourceBinding };
  const publish = (adopt: (created: boolean) => void) => launch.selectRestore(
    {
      commandId,
      member: {
        memberId: profile.memberId,
        binding,
        runtimeGeneration: generation,
        ...change.pairs,
        contextDigest: initialContextDigest(
          memberInitialInstructions(
            selected.name,
            selected.role,
            entry.delivery.teamName,
            profile.cwd
          )
        ),
        configRevision: config.configRevision,
        timeoutMs: profile.limits.timeoutMs,
        skipped: false,
        restore,
      },
    },
    () => runtime.validateRestoreSource({ sourceBinding, reference, binding, config }),
    adopt
  );
  let publishing = false;
  adoptMemberProfiles({ changes: [change], assertCurrent: () => publishing
    ? options.assertAuthority?.assertRestorePublication(binding) : options.assertAuthority?.(),
    publish(adopt) {
      const member = publish((created) => {
        publishing = true;
        try { adopt(created); }
        finally { publishing = false; }
        options.assertAuthority?.();
      });
      if (!managementValuesEqual(member.binding, binding)) throw new RuntimeOwnerError('conflict');
      return member;
    },
    readOriginal: readMemberProfileOriginal,
    adopt(_change, selection) {
      if (!selection) throw new RuntimeOwnerError('hold');
      entry.profile = profile;
      entry.binding = binding;
      entry.delivery = { ...entry.delivery, ...binding };
      selected.delivery = entry.delivery;
      entry.config = config;
      entry.selection = selection;
      delete entry.provider;
      delete entry.endpoint;
      delete entry.endpointExpiresAtMs;
      options.rekey(sourceBinding, entry);
    },
  });
  attachCheckpointModelReadiness(launch, entry, commandId, () => options.assertAuthority?.(), policy?.commandId);
  const opening = launch.startMember(profile.memberId, options.assertAuthority);
  if (opening) await opening;
  return { binding, record: runtime.readSession(binding).record };
}
