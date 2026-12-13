import { ipcRenderer } from 'electron';

import { GETTOK_CHANNELS } from '../contracts';

import type { GetTokNativeApi, GetTokSnapshot } from '../contracts';

export function createGetTokBridge(): GetTokNativeApi {
  return {
    getSnapshot: () => ipcRenderer.invoke(GETTOK_CHANNELS.snapshot),
    signIn: () => ipcRenderer.invoke(GETTOK_CHANNELS.signIn),
    cancelSignIn: () => ipcRenderer.invoke(GETTOK_CHANNELS.cancel),
    disconnect: (expectedAccountId) =>
      ipcRenderer.invoke(GETTOK_CHANNELS.disconnect, expectedAccountId),
    refresh: () => ipcRenderer.invoke(GETTOK_CHANNELS.refresh),
    openPortal: (request) => ipcRenderer.invoke(GETTOK_CHANNELS.portal, request),
    ensureRecipient: (request) => ipcRenderer.invoke(GETTOK_CHANNELS.recipient, request),
    onChanged(listener) {
      const handler = (_event: Electron.IpcRendererEvent, snapshot: GetTokSnapshot) =>
        listener(snapshot);
      ipcRenderer.on(GETTOK_CHANNELS.changed, handler);
      return () => {
        ipcRenderer.removeListener(GETTOK_CHANNELS.changed, handler);
      };
    },
  };
}
