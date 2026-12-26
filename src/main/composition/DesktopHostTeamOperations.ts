import { BackendRoutingError } from '@features/agent-backend/main';

import type { HostTeamOperationIntegration } from '@features/agent-backend/main';

let integration: HostTeamOperationIntegration | undefined;

export function configureDesktopHostTeamOperations(value: HostTeamOperationIntegration): void {
  integration = value;
}

/** IPC can be registered before asynchronous startup has composed its source owner. */
export function requireDesktopHostTeamOperations(): HostTeamOperationIntegration {
  if (!integration) throw new BackendRoutingError('hold');
  return integration;
}

export function clearDesktopHostTeamOperations(): void {
  integration = undefined;
}
