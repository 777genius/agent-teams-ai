import { LOCAL_TEAM_TOOLS_UNCONFIRMED } from './providerPrepareDiagnosticsModels';

import type {
  ProviderPrepareDiagnosticsModelResult,
  ProviderPrepareDiagnosticsResult,
} from './providerPrepareDiagnosticsModels';
import type { TeamProvisioningPrepareResult } from '@shared/types';

type Prepare = (...args: never[]) => Promise<TeamProvisioningPrepareResult>;
/**
 * A ready captured result with a proof covers every model the call asked about. A line
 * scoped to the model, such as a warning, still decides how that model is shown.
 *
 * The Create proof is final in the same way: Main grants it only after the Host completed every
 * selected model group of the whole draft. A second (deep) call for the same preparation would
 * only recapture the readiness origin, which the Host refuses against its anchored original.
 */
export function hasFinalCapturedProof(
  result: TeamProvisioningPrepareResult,
  modelScopedEntries: readonly string[]
): boolean {
  return (
    result.ready &&
    (result.capturedTeamReadiness !== undefined || result.createdTeamReadiness !== undefined) &&
    modelScopedEntries.length === 0
  );
}
const isLocalTeamToolsNote = (model: ProviderPrepareDiagnosticsModelResult): boolean =>
  model.status === 'notes' && model.noteCode === LOCAL_TEAM_TOOLS_UNCONFIRMED;
/**
 * A Host proof stays with a ready result. It also stays with notes when every note is a local
 * model the dialog has no team-tool evidence for: that note never blocked Launch before Host
 * checks existed, and the Host still admits Launch only from its own proof. Any other note,
 * including one without a warning line, failure or warning drops the proof.
 */
export function keepsCapturedProof(result: ProviderPrepareDiagnosticsResult): boolean {
  if (result.status === 'ready') return true;
  const models = Object.values(result.modelResultsById);
  const noted = models.filter(isLocalTeamToolsNote);
  return (
    result.status === 'notes' &&
    noted.length > 0 &&
    models.every((model) => model.status === 'ready' || isLocalTeamToolsNote(model)) &&
    result.warnings.every((warning) => noted.some((model) => model.warningLine === warning))
  );
}
/** Keep scope separate from reusable model presentation caches. Every last source read must agree. */
export function withCapturedTeamReadiness<T extends { prepareProvisioning: Prepare }>(
  run: (input: T) => Promise<ProviderPrepareDiagnosticsResult>
): (input: T) => Promise<ProviderPrepareDiagnosticsResult> {
  return async (input) => {
    let proof: TeamProvisioningPrepareResult['capturedTeamReadiness'];
    let createdProof: TeamProvisioningPrepareResult['createdTeamReadiness'];
    const prepareProvisioning = async (...args: Parameters<T['prepareProvisioning']>) => {
      try {
        const result = await input.prepareProvisioning(...args);
        proof = result.ready ? result.capturedTeamReadiness : undefined;
        createdProof = result.ready ? result.createdTeamReadiness : undefined;
        return result;
      } catch (error) {
        proof = undefined;
        createdProof = undefined;
        throw error;
      }
    };
    const result = await run({ ...input, prepareProvisioning } as T);
    return keepsCapturedProof(result)
      ? {
          ...result,
          ...(proof ? { capturedTeamReadiness: proof } : {}),
          ...(createdProof ? { createdTeamReadiness: createdProof } : {}),
        }
      : result;
  };
}
