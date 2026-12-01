import { ipcRenderer } from 'electron';

import {
  PR_MONITOR_CANCEL_BOARD_CHANNEL,
  PR_MONITOR_CHANNEL,
  PR_MONITOR_CONSENT_CHANNEL,
  PR_MONITOR_LOGIN_CHANNEL,
  PR_MONITOR_OBSERVE_PROJECTION_CHANNEL,
  PR_MONITOR_PRODUCTION_CHANNEL,
} from '../contracts';

import type { PrMonitorApi } from '../contracts';

export function createPrMonitorBridge(): PrMonitorApi {
  return {
    beginLogin: (request) =>
      ipcRenderer.invoke(PR_MONITOR_LOGIN_CHANNEL, { ...request, operation: 'begin' }),
    pollLogin: (request) =>
      ipcRenderer.invoke(PR_MONITOR_LOGIN_CHANNEL, { ...request, operation: 'poll' }),
    cancelLogin: (request) =>
      ipcRenderer.invoke(PR_MONITOR_LOGIN_CHANNEL, { ...request, operation: 'cancel' }),
    signOut: (request) =>
      ipcRenderer.invoke(PR_MONITOR_LOGIN_CHANNEL, { ...request, operation: 'sign-out' }),
    describe: (request) =>
      ipcRenderer.invoke(PR_MONITOR_CHANNEL, { ...request, operation: 'describe' }),
    list: (request) => ipcRenderer.invoke(PR_MONITOR_CHANNEL, { ...request, operation: 'list' }),
    get: (request) => ipcRenderer.invoke(PR_MONITOR_CHANNEL, { ...request, operation: 'get' }),
    board: (request) => ipcRenderer.invoke(PR_MONITOR_CHANNEL, { ...request, operation: 'board' }),
    cancelBoardRead: (request) => ipcRenderer.invoke(PR_MONITOR_CANCEL_BOARD_CHANNEL, request),
    configureProduction: (request) => ipcRenderer.invoke(PR_MONITOR_PRODUCTION_CHANNEL, request),
    observeProjection: (request) =>
      ipcRenderer.invoke(PR_MONITOR_OBSERVE_PROJECTION_CHANNEL, request),
    connect: (request) => ipcRenderer.invoke(PR_MONITOR_CONSENT_CHANNEL, request, true),
    disconnect: (request) => ipcRenderer.invoke(PR_MONITOR_CONSENT_CHANNEL, request, false),
  };
}
