export const startProviderUiDiagnostics: string;
export const readProviderUiDiagnostics: string;
export const verifiedCompatibleProviderSummary: string;

export function projectPackagedStatusFailure(value: unknown): {
  diagnosticOnly: true;
  lastPhase: string;
  errorKind: 'other' | 'unobserved' | 'timeout' | 'cdp' | 'assertion' | 'startup';
  failureSite: string;
  cleanupError: boolean;
} | null;
