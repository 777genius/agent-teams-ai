import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { writeHostDiagnosticLine } from './writeHostDiagnosticLine.js';

export type WindowsLauncherPreparationPhase = 'prepare-win-local-failed' | 'prepare-win-bridge-failed'
  | 'prepare-win-request-failed' | 'prepare-win-reply-refused' | 'prepare-win-reply-unknown'
  | 'prepare-win-reply-invalid' | 'prepare-win-reply-unavailable'
  | 'prepare-win-settlement-failed' | 'prepare-win-post-failed';
export type CatalogPreparationPhase = 'prepare-source-failed' | 'prepare-target-profile-failed'
  | 'prepare-win-launcher-failed' | 'prepare-final-current-failed' | WindowsLauncherPreparationPhase;
export type CatalogFailurePhase = 'capture-failed' | 'initialize-failed' | 'prepare-failed'
  | 'admission-failed' | 'v1-read-failed' | 'v1-result-failed' | CatalogPreparationPhase;
const phases = new Set<CatalogFailurePhase>(['capture-failed', 'initialize-failed', 'prepare-failed',
  'admission-failed', 'v1-read-failed', 'v1-result-failed', 'prepare-source-failed',
  'prepare-target-profile-failed', 'prepare-win-launcher-failed', 'prepare-final-current-failed',
  'prepare-win-local-failed', 'prepare-win-bridge-failed', 'prepare-win-request-failed',
  'prepare-win-reply-refused', 'prepare-win-reply-unknown', 'prepare-win-reply-invalid',
  'prepare-win-reply-unavailable', 'prepare-win-settlement-failed', 'prepare-win-post-failed']);
let failures = 0, truncated = false;

/** TEST-only finite boundary evidence. No owner, native call or error is inspected. */
export function createCatalogFailureDiagnostic(
  requestId: unknown,
  input: { providerId?: string | undefined; includeModels?: boolean | undefined; runtimeOnly?: true | undefined },
  write: (line: string) => void = writeHostDiagnosticLine
): (phase: CatalogFailurePhase | undefined) => void {
  let identity: { requestIdHash: string; inputKind: string } | undefined;
  try {
    if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS === '1' && !truncated &&
      typeof requestId === 'string' && input && typeof input === 'object' && !types.isProxy(input)) {
      const provider = Object.getOwnPropertyDescriptor(input, 'providerId');
      const models = Object.getOwnPropertyDescriptor(input, 'includeModels');
      const runtime = Object.getOwnPropertyDescriptor(input, 'runtimeOnly');
      if ((!runtime || Object.hasOwn(runtime, 'value')) && (!provider || Object.hasOwn(provider, 'value') &&
        (provider.value === undefined || typeof provider.value === 'string')) &&
        (!models || Object.hasOwn(models, 'value') &&
        (models.value === undefined || typeof models.value === 'boolean'))) identity = {
        requestIdHash: createHash('sha256').update(requestId, 'utf8').digest('hex'),
        inputKind: runtime?.value === true ? 'runtime' : provider?.value !== undefined ? 'explicit-provider'
          : models?.value === true ? 'include-models' : 'directory',
      };
    }
  } catch { /* Diagnostics grant no authority and cannot reject original preparation. */ }
  return (phase): void => {
    try {
      if (!identity || truncated || phase === undefined || !phases.has(phase)) return;
      const observedPhase = failures < 32 ? phase : 'failure-truncated';
      if (failures < 32) failures++;
      else truncated = true;
      const line = `legacy-agent-host: opencode-catalog ${JSON.stringify({ ...identity, phase: observedPhase })}\n`;
      if (Buffer.byteLength(line, 'utf8') <= 256) write(line);
    } catch { /* Preserve the exact original result or refusal, including sink failure. */ }
  };
}
