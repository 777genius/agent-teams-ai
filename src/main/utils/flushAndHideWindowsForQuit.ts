import type { BrowserWindow, Session } from 'electron';

/** Called only after the existing renderer close-readiness decision permits quit. */
export function flushAndHideWindowsForQuit(windows: readonly BrowserWindow[]): void {
  const liveWindows = windows.filter((window) => !window.isDestroyed());
  const sessions = new Set<Session>();
  for (const window of liveWindows) {
    if (window.webContents.isDestroyed()) continue;
    const session = window.webContents.session;
    if (session.isPersistent()) sessions.add(session);
  }
  // DOMStorage writes can still be buffered after localStorage.setItem returns.
  // Commit through the original Electron session before hiding or tearing it down.
  for (const session of sessions) session.flushStorageData();
  for (const window of liveWindows) {
    if (!window.isDestroyed()) window.hide();
  }
}
