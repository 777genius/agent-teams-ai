import { BrowserWindow } from 'electron';

import {
  isBoardReadIdentity,
  isMonitorRequest,
  monitorFailure,
  PR_MONITOR_CANCEL_BOARD_CHANNEL,
  PR_MONITOR_CHANNEL,
  PR_MONITOR_CONSENT_CHANNEL,
  PR_MONITOR_LOGIN_CHANNEL,
  PR_MONITOR_OBSERVE_PROJECTION_CHANNEL,
  PR_MONITOR_PRODUCTION_CHANNEL,
} from '../../../contracts';

import { createBoardReadCoordinator } from './boardReadCoordinator';

import type { PrMonitorFeature } from '../../composition/createPrMonitorFeature';
import type { IpcMain } from 'electron';

export function registerPrMonitorIpc(
  ipcMain: IpcMain,
  feature: PrMonitorFeature,
  senderId: () => number | undefined,
  trustedUrl: (url: string) => boolean
): () => void {
  const boards = createBoardReadCoordinator((request, signal) => feature.read(request, signal));
  ipcMain.handle(PR_MONITOR_CHANNEL, (event, request: unknown) => {
    if (
      event.sender.id !== senderId() ||
      event.senderFrame !== event.sender.mainFrame ||
      !trustedUrl(event.senderFrame?.url ?? '')
    )
      return monitorFailure('forbidden', 'Open Pull Requests in the desktop window.');
    return isMonitorRequest(request) && request.operation === 'board'
      ? boards.read(event.sender.id, request)
      : feature.read(request);
  });
  ipcMain.handle(PR_MONITOR_CONSENT_CHANNEL, (event, request: unknown, enabled: unknown) => {
    if (
      event.sender.id !== senderId() ||
      event.senderFrame !== event.sender.mainFrame ||
      !trustedUrl(event.senderFrame?.url ?? '') ||
      typeof enabled !== 'boolean'
    )
      return monitorFailure('forbidden', 'Open Pull Requests in the desktop window.');
    return feature.consent(request, enabled);
  });
  ipcMain.handle(PR_MONITOR_LOGIN_CHANNEL, (event, request: unknown) => {
    if (
      event.sender.id !== senderId() ||
      event.senderFrame !== event.sender.mainFrame ||
      !trustedUrl(event.senderFrame?.url ?? '')
    )
      return monitorFailure('forbidden', 'Open Pull Requests in the desktop window.');
    return feature.login(request);
  });
  ipcMain.handle(PR_MONITOR_PRODUCTION_CHANNEL, (event, request: unknown) => {
    if (
      event.sender.id !== senderId() ||
      event.senderFrame !== event.sender.mainFrame ||
      !trustedUrl(event.senderFrame?.url ?? '')
    )
      return monitorFailure('forbidden', 'Open Pull Requests in the desktop window.');
    return feature.configureProduction(request);
  });
  ipcMain.handle(PR_MONITOR_OBSERVE_PROJECTION_CHANNEL, (event, request: unknown) => {
    if (
      event.sender.id !== senderId() ||
      event.senderFrame !== event.sender.mainFrame ||
      !trustedUrl(event.senderFrame?.url ?? '')
    )
      return monitorFailure('forbidden', 'Open Pull Requests in the desktop window.');
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || !window.isVisible() || window.isMinimized()) return { ok: true, value: null };
    return feature.observeProjection(request);
  });
  ipcMain.handle(PR_MONITOR_CANCEL_BOARD_CHANNEL, (event, request: unknown) => {
    if (
      event.sender.id !== senderId() ||
      event.senderFrame !== event.sender.mainFrame ||
      !trustedUrl(event.senderFrame?.url ?? '')
    )
      return monitorFailure('forbidden', 'Open Pull Requests in the desktop window.');
    if (!isBoardReadIdentity(request))
      return monitorFailure('invalid_request', 'Invalid board operation.');
    boards.cancel(event.sender.id, request);
    return { ok: true, value: null };
  });
  return () => {
    boards.dispose();
    ipcMain.removeHandler(PR_MONITOR_CANCEL_BOARD_CHANNEL);
    ipcMain.removeHandler(PR_MONITOR_PRODUCTION_CHANNEL);
    ipcMain.removeHandler(PR_MONITOR_OBSERVE_PROJECTION_CHANNEL);
    ipcMain.removeHandler(PR_MONITOR_CHANNEL);
    ipcMain.removeHandler(PR_MONITOR_CONSENT_CHANNEL);
    ipcMain.removeHandler(PR_MONITOR_LOGIN_CHANNEL);
  };
}
