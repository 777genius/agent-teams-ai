import { createLogger } from '@shared/utils/logger';

/** Fixed internal reasons a captured Claude status read can throw; anything else is `other`. */
const reasons = new Map([
  ['Native Claude metadata is unavailable', 'metadata-unavailable'],
  ['Native Claude status context changed', 'claude-context-changed'],
  ['Native status context changed', 'status-context-changed'],
  ['Native model catalog is invalid', 'catalog-invalid'],
  ['Native runtime selection changed', 'selection-changed'],
  ['Captured compatible catalog is unavailable', 'compatible-catalog-unavailable'],
]);
const codes = new Set([
  'invalid',
  'conflict',
  'forbidden',
  'hold',
  'held',
  'busy',
  'unavailable',
  'shutting-down',
]);

/**
 * A failed captured Claude status read becomes a status with an unknown default. This records only
 * a closed reason, the error's closed code and whether the read was project-scoped, never its text.
 */
export function observeCapturedClaudeStatusFailure(error: unknown, projectScoped: boolean): void {
  try {
    const message = error instanceof Error ? error.message : undefined;
    const code =
      error && typeof error === 'object'
        ? Object.getOwnPropertyDescriptor(error, 'code')?.value
        : undefined;
    createLogger('RuntimeProvider:CapturedClaudeStatus').diagnostic(
      'Captured Claude status unavailable',
      {
        reason: (message !== undefined && reasons.get(message)) || 'other',
        code: typeof code === 'string' && codes.has(code) ? code : null,
        name: error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : null,
        projectScoped,
      }
    );
  } catch {
    // A diagnostic cannot change the unknown-default status that is returned.
  }
}
