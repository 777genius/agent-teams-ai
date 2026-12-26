import { MAX_RUNTIME_INPUT_BYTES, RuntimeOwnerError } from '../runtime/contracts.js';
import { deliveryFingerprint, normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { runtimeInputFits } from '../runtime/runtimeDelivery.js';
import { projectMemberInput } from './projectMemberInput.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeBinding, RuntimeDelivery } from '../runtime/contracts.js';
import type { TeamInputPreflight, TeamInputPreparation } from '../team/ports.js';
import type { MemberEntry } from './MemberEntry.js';
import type { HostedTeam } from './MemberEntry.js';
import { managementValuesEqual } from '../management/identity.js';

/** The Coordinator keeps its owners; this adapter retains only their original callbacks. */
export function createCoordinatedRuntimeDeliveryPort(options: {
  runtime: RuntimeOwner;
  teams: ReadonlyMap<string, HostedTeam>;
  assertAvailable(teamId: string): void;
  assertWriter(): void;
  isSealed(): boolean;
  prepareInput: TeamInputPreparation;
}) {
  return createRuntimeDeliveryPort(
    options.runtime,
    (binding) => options.assertAvailable(binding.teamId),
    (intent) => {
      const original = structuredClone(intent),
        team = options.teams.get(intent.binding.teamId);
      const owner = team?.owner;
      return options.prepareInput(
        {
          binding: original.binding,
          content: original.content,
          ...(original.attachments ? { attachments: original.attachments } : {}),
        },
        () => {
          options.assertWriter();
          options.assertAvailable(original.binding.teamId);
          if (
            options.isSealed() ||
            !team ||
            !owner ||
            options.teams.get(original.binding.teamId) !== team ||
            team.owner !== owner ||
            !managementValuesEqual(intent, original) ||
            !owner.authorizeDeliveryIntent(original, 'prepare')
          )
            throw new RuntimeOwnerError('hold');
        }
      );
    }
  );
}

/** Existing delivery operations retain original capture availability and immutable identity. */
export function createRuntimeDeliveryPort(
  runtime: RuntimeOwner,
  assertAvailable: (binding: RuntimeBinding) => void,
  prepareDelivery?: (intent: RuntimeDelivery) => ReturnType<TeamInputPreparation>
) {
  return {
    fingerprintDelivery: deliveryFingerprint,
    admitDelivery: async (raw: RuntimeDelivery) => {
      assertAvailable(raw.binding);
      if (!prepareDelivery) return runtime.admitDelivery(raw);
      const intent = structuredClone(raw);
      const previous = await runtime.lookupDelivery(intent);
      assertAvailable(intent.binding);
      if (previous.outcome !== 'not_admitted' || previous.receipt !== undefined) return previous;
      const preparation = prepareDelivery(intent);
      let proof: Awaited<ReturnType<TeamInputPreparation>['result']>;
      try {
        proof = await preparation.result;
      } finally {
        if (!(await preparation.settlement).confirmed) throw new RuntimeOwnerError('hold');
      }
      proof.assertCurrent();
      assertAvailable(intent.binding);
      return runtime.admitDelivery(intent);
    },
    acceptsDelivery: (binding: RuntimeBinding) => {
      assertAvailable(binding);
      const { record, attached } = runtime.readSession(binding);
      return attached && !!record?.nativeReady && record.phase === 'allocated' && !record.sealed;
    },
    lookupDelivery: (intent: RuntimeDelivery) => {
      assertAvailable(intent.binding);
      return runtime.lookupDelivery(intent);
    },
    cancelDelivery: (...args: Parameters<RuntimeOwner['cancelDelivery']>) => {
      assertAvailable(args[0].binding);
      return runtime.cancelDelivery(...args);
    },
  };
}

/** Pure captured input validation before product publication or fresh Runtime admission. */
export function preflightMemberInput(options: {
  entry: MemberEntry;
  storageRoot: string;
  input: Parameters<TeamInputPreflight>[0];
  assertCurrent(): void;
}): boolean {
  const { entry, input } = options;
  options.assertCurrent();
  if (
    runtimeDigest(normalizeBinding(input.binding)) !==
    runtimeDigest(normalizeBinding(entry.binding))
  )
    throw new RuntimeOwnerError('forbidden');
  const limit = entry.profile.limits.inputBytes;
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > MAX_RUNTIME_INPUT_BYTES)
    throw new RuntimeOwnerError('hold');
  return runtimeInputFits(
    projectMemberInput(options).content,
    Math.min(MAX_RUNTIME_INPUT_BYTES, limit)
  );
}
