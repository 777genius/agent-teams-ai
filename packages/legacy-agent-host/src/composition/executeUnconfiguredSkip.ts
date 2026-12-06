import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest as digest } from '../runtime/identity.js';
import type { MemberActionInput, createLaunchMemberActions } from '../team-launch/memberActions.js';
import { managementValuesEqual } from '../management/identity.js';
import { sameProfileDigestPair } from '../management/commandIdentity.js';
import { transitionRuntimeMember } from './transitionRuntimeMember.js';
import type { RuntimeMemberObservation } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';

/** A configured cold Skip needs original custody and pairs, never private profile derivation. */
export function executeObservedMemberSkip(
  options: {
    observation: RuntimeMemberObservation;
    readObservation(): RuntimeMemberObservation;
    actions: ReturnType<typeof createLaunchMemberActions>;
    runtime: RuntimeOwner;
    assertCurrent(): void;
  },
  operation: 'prepare' | 'execute',
  input: MemberActionInput
) {
  if (input.action !== 'skip') throw new RuntimeOwnerError('invalid');
  const { observation, actions } = options;
  options.assertCurrent();
  observation.assertProfileIdentity();
  const profile = structuredClone(observation.profile),
    binding = structuredClone(observation.binding),
    config = structuredClone(observation.config),
    pairs = structuredClone(observation.profilePairs);
  const source = actions.source(input.memberId),
    selected = { ...source, skipped: true };
  if (
    !pairs ||
    input.launchId !== binding.runId ||
    input.memberId !== binding.memberId ||
    input.expectedGeneration !== binding.generation ||
    !managementValuesEqual(source.binding, binding) ||
    !sameProfileDigestPair(
      source.configurationDigest,
      source.configurationIdentity,
      pairs.configurationDigest,
      pairs.configurationIdentity
    ) ||
    !sameProfileDigestPair(
      source.baseConfigurationDigest,
      source.baseConfigurationIdentity,
      pairs.baseConfigurationDigest,
      pairs.baseConfigurationIdentity
    )
  )
    throw new RuntimeOwnerError('conflict');
  const current = () => {
    options.assertCurrent();
    const value = options.readObservation();
    value.assertProfileIdentity();
    if (
      value.team.owner !== observation.team.owner ||
      !managementValuesEqual(value.binding, binding) ||
      !managementValuesEqual(value.profile, profile) ||
      !managementValuesEqual(value.config, config) ||
      !managementValuesEqual(value.profilePairs, pairs)
    )
      throw new RuntimeOwnerError('hold');
  };
  const known = actions.lookup(input.commandId);
  if (known && !managementValuesEqual(known.input, input)) throw new RuntimeOwnerError('conflict');
  if (known && (operation === 'prepare' || known.phase !== 'prepared'))
    return Promise.resolve(known);
  current();
  if (operation === 'prepare') return Promise.resolve(actions.prepare(input, selected).record);
  if (!known) throw new RuntimeOwnerError('conflict');
  return transitionRuntimeMember({
    input,
    sourceBinding: binding,
    selected,
    actions,
    runtime: options.runtime,
    assertOriginalAuthority: current,
    assertNewWorkAllowed() {
      throw new RuntimeOwnerError('invalid');
    },
    retireOriginal: async () => true,
    retireUnallocated: async () => true,
    installSelected(publish) {
      current();
      publish(() => {
        current();
        if (!managementValuesEqual(actions.source(input.memberId), selected))
          throw new RuntimeOwnerError('hold');
      });
    },
    startSelected: () => undefined,
  });
}

/** Captured launch has no configured entry. Only the actual launch's unclaimed/no-allocation proof can skip it. */
export function executeUnconfiguredSkip(
  options: {
    actions: ReturnType<typeof createLaunchMemberActions>;
    assertCurrent(): void;
    installSkipped(): void;
  },
  operation: 'prepare' | 'execute',
  input: MemberActionInput
) {
  options.assertCurrent();
  const { actions } = options,
    known = actions.lookup(input.commandId);
  if (known && digest(known.input) !== digest(input)) throw new RuntimeOwnerError('conflict');
  if (known && (operation === 'prepare' || known.phase !== 'prepared')) return known;
  if (input.action !== 'skip') throw new RuntimeOwnerError('hold');
  if (operation === 'prepare')
    return actions.prepare(input, { ...actions.source(input.memberId), skipped: true }).record;
  if (!known) throw new RuntimeOwnerError('conflict');
  if (!actions.proveNoAllocation(input.commandId)) {
    actions.refusePrepared(input.commandId);
    throw new RuntimeOwnerError('hold');
  }
  const requested = actions.request(input.commandId);
  if (!requested.created) return requested.record;
  options.assertCurrent();
  actions.unallocated(input.commandId);
  actions.publish(input.commandId);
  options.installSkipped();
  return actions.lookup(input.commandId);
}
