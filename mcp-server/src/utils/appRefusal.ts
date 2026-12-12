import { UserError } from 'fastmcp';

/** Preserve app refusal codes and uncertain outcomes through the MCP tool error boundary. */
export function asClientRefusal(error: unknown): unknown {
  const refusal = error as {
    appRefusal?: unknown;
    code?: unknown;
    outcome?: unknown;
    commandId?: unknown;
  } | null;
  if (!(error instanceof Error) || refusal?.appRefusal !== true || typeof refusal.code !== 'string')
    return error;
  const { code, outcome, commandId } = refusal;
  const details = {
    code,
    ...(outcome &&
    (typeof outcome === 'object' ||
      ['not-dispatched', 'rejected', 'unknown'].includes(String(outcome)))
      ? { outcome }
      : {}),
    ...(typeof commandId === 'string' &&
    commandId.trim() &&
    commandId.length <= 256 &&
    !/[\0\r\n]/u.test(commandId)
      ? { commandId }
      : {}),
  };
  return Object.assign(new UserError(`[${code}] ${error.message}`, details), details);
}
