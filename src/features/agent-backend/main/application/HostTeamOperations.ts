import { TeamCreationRefusal } from '../../contracts';

import { BackendRoutingError, captureBackendPayload } from './backendBinding';

import type { BackendHandle } from '../../contracts';
import type { CapturedTeamRegistry } from '../infrastructure/CapturedTeamRegistry';
import type { BackendRequestGuard } from './backendBinding';
import type { CapturedTeamCreationPort } from './createdHostTeam';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';
import type { LiveRosterCaptureView } from '@agent-teams/legacy-agent-host/team-host/readiness';
import type {
  CreateTeamRegistryPayload,
  TeamRegistryRecord,
} from '@agent-teams/legacy-agent-host/team-registry/contracts';
import type { CreateTeamLaunchPreparationInput } from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';

/** Private app-shell boundary around an original Host operation, before source capture. */
export interface HostTeamOperation {
  ownerResourceRef: string;
  contextId: string;
  commandId: string;
  method: string;
  payload: JsonValue;
  handle?: BackendHandle;
}

/** Observe the original private capture before the existing native continuation. */
export type HostRosterCaptureObserver = (
  capture: LiveRosterCaptureView,
  execution: BackendHandle
) => Promise<void>;

/** The Host retains command admission, retries and runtime custody. */
export interface HostTeamOperationIntegration {
  <T>(
    operation: HostTeamOperation,
    dispatch: (observeRoster?: HostRosterCaptureObserver) => Promise<T>
  ): Promise<T>;
  /** Acquire the existing configuration owner before entering the roster ledger fence. */
  withRosterConfiguration?<T>(operation: HostTeamOperation, work: () => Promise<T>): Promise<T>;
  /**
   * Prepare the sources of one serialized model check before its first probe captures them.
   * Each listed `team.launch.probe.start` is still admitted and prepared on its own later.
   */
  prepareProbeSources?(
    operations: readonly HostTeamOperation[],
    assertCurrent: () => void
  ): Promise<void>;
}

export function runHostTeamOperation<T>(
  integrate: HostTeamOperationIntegration | undefined,
  operation: HostTeamOperation,
  dispatch: (observeRoster?: HostRosterCaptureObserver) => Promise<T>
): Promise<T> {
  return integrate ? integrate(structuredClone(operation), dispatch) : dispatch();
}

export function createConfiguredTeamOperation(options: {
  client: Pick<CapturedTeamRegistry, 'create' | 'lookup'>;
  ownerResourceRef: string;
  commandId: string;
  payload: CreateTeamRegistryPayload;
  guard?: BackendRequestGuard;
  integration: HostTeamOperationIntegration | undefined;
  register(record: TeamRegistryRecord): Promise<void>;
}) {
  const { client, commandId, payload, guard } = options;
  return runHostTeamOperation(
    options.integration,
    {
      ownerResourceRef: options.ownerResourceRef,
      contextId: payload.contextId,
      commandId,
      method: 'team.registry.create',
      payload: captureBackendPayload(payload),
    },
    async () => {
      let receipt;
      try {
        receipt = await client.create(commandId, payload, guard);
      } catch (originalError) {
        // An uncertain response permits one original read, never a replacement create.
        try {
          receipt = await client.lookup(commandId, payload, guard);
        } catch {
          // Only an original absent lookup can release a definitive Create refusal.
          if (originalError instanceof TeamCreationRefusal)
            throw new BackendRoutingError('hold', 'unknown');
          // A refused recovery read cannot downgrade the original dispatch's uncertainty.
          throw originalError;
        }
        if (!receipt) throw originalError;
      }
      if (receipt.commandId !== commandId || receipt.phase !== 'published')
        throw new BackendRoutingError('hold', 'unknown');
      await options.register(receipt.record);
      return { handleId: receipt.record.binding.handleId };
    }
  );
}

/** Read/cancel keep the same captured owner and original preparation; no replacement launch. */
export function withTeamCreationOperations(
  createTarget: (
    observe: (
      commandId: string,
      input: CreateTeamLaunchPreparationInput,
      result: Awaited<ReturnType<CapturedTeamRegistry['captureCreation']>>
    ) => Promise<unknown>
  ) => CapturedTeamCreationPort,
  owner: Pick<HostTeamOperation, 'ownerResourceRef' | 'contextId'>,
  integration: () => HostTeamOperationIntegration | undefined
): CapturedTeamCreationPort {
  const target = createTarget((commandId, input, result) =>
    runHostTeamOperation(
      integration(),
      {
        ...owner,
        commandId,
        method: 'team.creation.capture',
        payload: captureBackendPayload(input),
      },
      async () => result
    )
  );
  return {
    prepare: (action, input, readiness) => {
      const captured = structuredClone(input);
      return runHostTeamOperation(
        integration(),
        {
          ...owner,
          commandId: captured.preparationId,
          method: `team.creation.${action}`,
          payload: captureBackendPayload(captured),
        },
        () => target.prepare(action, captured, readiness)
      );
    },
    status: (probeCommandId, input) => {
      const captured = structuredClone(input);
      return runHostTeamOperation(
        integration(),
        {
          ...owner,
          commandId: probeCommandId,
          method: 'team.creation.probe.status',
          payload: captureBackendPayload(captured),
        },
        () => target.status(probeCommandId, captured)
      );
    },
    submit: (commandId, input) => {
      const captured = structuredClone(input);
      return runHostTeamOperation(
        integration(),
        {
          ...owner,
          commandId,
          method: 'team.creation.submit',
          payload: captureBackendPayload(captured),
        },
        () => target.submit(commandId, captured)
      );
    },
  };
}
