import { memberInitialInstructions } from './TeamLaunchComposition.js';
import { initialContextDigest } from '../team-launch/context.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import { adoptMemberProfiles, prepareMemberProfile, readMemberProfileOriginal, readMemberProfilePairs } from './createMemberEntry.js';
import { applyLaunchConfiguration } from './launchConfiguration.js';
import type { JsonValue } from '../contracts.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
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
  /** Full launch options of a new model or effort selection; absent keeps the current one. */
  configuration?: JsonValue;
  /** Return from the entry's current failed change to that change's own checkpoint source. */
  returnFromFailed?: boolean;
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
    ...(options.configuration === undefined ? {} : { configuration: options.configuration }),
    ...(options.returnFromFailed ? { returnFromFailed: true } : {}),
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

/**
 * The lead's settings change never became ready, or a restore generation was released without ever
 * owning a session (the Host quit during its open): either way its conversation continues only
 * through the return to the checkpoint it started from.
 */
export function rejectedChange(
  entry: Pick<MemberEntry, 'selection' | 'team' | 'binding'>,
  runtime?: Pick<RuntimeOwner, 'readSession'>
): boolean {
  const { restore, restoreSource } = entry.selection ?? {};
  if (!restore) return false;
  if (restoreSource && entry.team.owner.nativeRoster.leadRuntime(restore.commandId)?.phase === 'rejected')
    return true;
  const record = runtime?.readSession(entry.binding).record;
  return !!record && record.phase === 'closed' && record.custody === 'released' &&
    record.sessionRef === undefined && record.restoredFrom !== undefined;
}

/** The target generation names its whole command, so a replay with other options is a conflict. */
function targetGeneration(input: {
  commandId: string;
  reference: string;
  sourceBinding: RuntimeBinding;
  configuration?: JsonValue | undefined;
  replaces?: RuntimeBinding | undefined;
}): string {
  const { commandId, reference, sourceBinding, configuration, replaces } = input;
  return `restore-${runtimeDigest({
    commandId,
    reference,
    sourceBinding,
    ...(configuration === undefined ? {} : { configuration }),
    ...(replaces === undefined ? {} : { replaces }),
  })}`;
}

/** The profile this command selects; only a return reads the failed change's recorded source. */
function selectedProfile(options: RestoreOptions, generation: number): RuntimeMemberProfile {
  const { entry, configuration } = options;
  const earlier = entry.selection?.restoreSource;
  if (options.returnFromFailed) {
    if (configuration !== undefined) throw new RuntimeOwnerError('invalid');
    // A restore that never opened and changed nothing returns to the same selection.
    if (!earlier) return { ...structuredClone(entry.profile), generation };
    const profile =
      earlier.configuration === undefined
        ? structuredClone(entry.baseProfile)
        : applyLaunchConfiguration(entry.baseProfile, earlier.configuration);
    if (profile.configRevision !== earlier.configRevision) throw new RuntimeOwnerError('hold');
    return { ...profile, generation };
  }
  if (configuration === undefined) return { ...structuredClone(entry.profile), generation };
  if (entry.profile.provider === 'opencode') throw new RuntimeOwnerError('invalid');
  return { ...applyLaunchConfiguration(entry.baseProfile, configuration), generation };
}

async function restoreSelectedMember(options: RestoreOptions): Promise<RestoreResult> {
  const { entry, runtime, launch, commandId, reference } = options;
  options.assertAuthority?.();
  const known = launch.restoreSelection(commandId, entry.profile.memberId, reference);
  if (known) {
    if (!known.binding) throw new RuntimeOwnerError('hold');
    const source = known.restore!.sourceBinding;
    const failed = source.generation === options.expectedGeneration
      ? undefined
      : normalizeBinding({ ...source, generation: options.expectedGeneration });
    if (
      known.binding.generation !==
        targetGeneration({
          commandId,
          reference,
          sourceBinding: source,
          configuration: options.configuration,
          replaces: failed,
        })
    )
      throw new RuntimeOwnerError('conflict');
    if (runtimeDigest(known.binding) === runtimeDigest(entry.binding)) {
      attachCheckpointModelReadiness(launch, entry, commandId, () => options.assertAuthority?.());
      const opening = launch.startMember(entry.profile.memberId, options.assertAuthority);
      if (opening) await opening;
    }
    return { binding: known.binding, record: runtime.readSession(known.binding).record };
  }
  const previousBinding = structuredClone(entry.binding), sourceProfile = structuredClone(entry.profile);
  if (previousBinding.generation !== options.expectedGeneration)
    throw new RuntimeOwnerError('conflict');
  const replaces = options.returnFromFailed ? normalizeBinding(previousBinding) : undefined;
  const failedRestore = entry.selection?.restore;
  if (replaces && failedRestore?.reference !== reference) throw new RuntimeOwnerError('conflict');
  const sourceBinding = replaces ? structuredClone(failedRestore!.sourceBinding) : previousBinding;
  // A failed change which never opened has no Runtime record; publication then requires that this
  // launch journal never claimed it either.
  const assertReleased = () => {
    const observed = runtime.readSession(previousBinding);
    if (observed.attached || (observed.record
      ? observed.record.phase !== 'closed' || observed.record.custody !== 'released'
      : !replaces))
      throw new RuntimeOwnerError('hold');
    // Once its settings are published the change succeeded, whatever happened to it later.
    if (replaces && entry.team.owner.nativeRoster.leadRuntime(failedRestore!.commandId)?.phase === 'published')
      throw new RuntimeOwnerError('conflict');
  };
  assertReleased();
  const { configurationDigest, configurationIdentity } = readMemberProfilePairs(entry);
  const policy = entry.profile.provider === 'opencode' ? launch.readModelReadinessSource({
    binding: previousBinding, configRevision: entry.profile.configRevision,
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
  const profile = selectedProfile(options, generation);
  const recipe = {
    ...(options.configuration === undefined ? {} : { configuration: options.configuration }),
    ...(replaces ? { replaces } : {}),
  };
  const binding = {
    ...previousBinding,
    generation: targetGeneration({ commandId, reference, sourceBinding, ...recipe }),
  };
  const current = () => {
    options.assertAuthority?.();
    assertReleased();
    if (!managementValuesEqual(entry.profile, sourceProfile) ||
        !managementValuesEqual(entry.binding, previousBinding) ||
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
      ...recipe,
    },
    () => runtime.validateRestoreSource({ sourceBinding, reference, binding, config,
      ...(options.configuration === undefined ? {} : { sourceConfigRevision: sourceProfile.configRevision }) }),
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
      options.rekey(previousBinding, entry);
    },
  });
  attachCheckpointModelReadiness(launch, entry, commandId, () => options.assertAuthority?.(), policy?.commandId);
  const opening = launch.startMember(profile.memberId, options.assertAuthority);
  if (opening) await opening;
  return { binding, record: runtime.readSession(binding).record };
}
