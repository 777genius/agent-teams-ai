import { ManagementCommandError } from '../management/commandRecords.js';
import { nativeCoordinationPurpose, nativeLocalReadinessPurpose } from '../management/ModelProbeOwner.js';
import type { ModelProbeOwner, ModelProbeInput, ModelProbePreparation, NativeModelProbePurpose } from '../management/ModelProbeOwner.js';
import type { ModelReadinessProbeScope, StoredManagementCommand } from '../management/commandRecords.js';

/** The existing probe owner owns cancellation before any asynchronous account preparation begins. */
export function startPreparedManagementProbe(options: {
  owner: ModelProbeOwner;
  input: ModelProbeInput;
  purpose?: NativeModelProbePurpose;
  scope?: ModelReadinessProbeScope;
  current(): boolean;
  readOriginal(): StoredManagementCommand | undefined;
  prepare(assertOriginal: () => void): Promise<ModelProbePreparation>;
}) {
  const { owner, input, purpose, scope } = options;
  const start = (current: () => boolean, prepare?: ModelProbePreparation) => purpose === nativeLocalReadinessPurpose
    ? owner.startNativeReadiness(input, current, scope, prepare)
    : purpose === nativeCoordinationPurpose
      ? owner.startNativeCoordination(input, current, prepare)
      : owner.start(input, current, prepare);
  const previous = options.readOriginal();
  // An exact retained legacy replay allocates nothing and does not acquire a new identity.
  if (previous && previous.selectionFingerprintKdf === undefined) return Promise.resolve(start(options.current));
  return owner.prepareContextual(input.commandId, input.context,
    { operation: 'management.probe', profileId: input.profileId, configRevision: input.configRevision, input, purpose, scope }, async current => {
      const check = () => {
        if (!current() || !options.current()) throw new ManagementCommandError('held');
      };
      check();
      const prepare = await options.prepare(check);
      check();
      return start(() => current() && options.current(), prepare);
    });
}
