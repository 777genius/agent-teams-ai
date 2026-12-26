import { EXTERNAL_AGENT_CONNECTION_CHANNELS, EXTERNAL_AGENT_RUN_CHANNELS } from '../contracts';

import type { AppConnectionContext, ExternalAgentConnectionApi } from '../contracts';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';

export function registerExternalAgentConnectionIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  connection: ExternalAgentConnectionApi & {
    assertMcpRegistrationSender?(event: IpcMainInvokeEvent, expected?: AppConnectionContext): void;
  }
): void {
  ipcMain.handle(EXTERNAL_AGENT_CONNECTION_CHANNELS.getInfo, () => connection.getConnectionInfo());
  ipcMain.handle(EXTERNAL_AGENT_CONNECTION_CHANNELS.retry, () => connection.retryConnection());
  ipcMain.handle(
    EXTERNAL_AGENT_CONNECTION_CHANNELS.registration,
    async (event, expected: AppConnectionContext) => {
      if (!connection.assertMcpRegistrationSender || !connection.getMcpRegistration)
        throw new Error('App connection setup is unavailable.');
      connection.assertMcpRegistrationSender(event, expected);
      const captured = await connection.getMcpRegistration(expected);
      connection.assertMcpRegistrationSender(event, expected);
      return captured;
    }
  );
  ipcMain.handle(
    EXTERNAL_AGENT_CONNECTION_CHANNELS.getConfirmation,
    () => connection.getPendingConfirmation?.() ?? null
  );
  ipcMain.handle(EXTERNAL_AGENT_CONNECTION_CHANNELS.dismissConfirmation, (_event, id: unknown) =>
    typeof id === 'string' ? connection.dismissConfirmation?.(id) : undefined
  );
  if (connection.directRun) {
    const run = connection.directRun;
    ipcMain.handle(EXTERNAL_AGENT_RUN_CHANNELS.availability, () => run.getAvailability());
    ipcMain.handle(EXTERNAL_AGENT_RUN_CHANNELS.start, (_event, input) => run.start(input));
    ipcMain.handle(EXTERNAL_AGENT_RUN_CHANNELS.snapshot, () => run.getSnapshot());
    ipcMain.handle(EXTERNAL_AGENT_RUN_CHANNELS.cancel, (_event, input) => run.cancel(input));
  }
}

export function removeExternalAgentConnectionIpc(ipcMain: Pick<IpcMain, 'removeHandler'>): void {
  ipcMain.removeHandler(EXTERNAL_AGENT_CONNECTION_CHANNELS.getInfo);
  ipcMain.removeHandler(EXTERNAL_AGENT_CONNECTION_CHANNELS.retry);
  ipcMain.removeHandler(EXTERNAL_AGENT_CONNECTION_CHANNELS.registration);
  ipcMain.removeHandler(EXTERNAL_AGENT_CONNECTION_CHANNELS.getConfirmation);
  ipcMain.removeHandler(EXTERNAL_AGENT_CONNECTION_CHANNELS.dismissConfirmation);
  for (const channel of Object.values(EXTERNAL_AGENT_RUN_CHANNELS)) ipcMain.removeHandler(channel);
}
