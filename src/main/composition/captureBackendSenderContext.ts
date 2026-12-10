import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';

/** Retain the original shell, sender and selected context for asynchronous work. */
export function createBackendSenderGuard<
  T extends { captureSender(event: IpcMainInvokeEvent): string | null },
>(current: () => T | undefined) {
  return (
      original: T,
      event: IpcMainInvokeEvent,
      contextId: string,
      contextSelection: { isCurrent(): boolean } | undefined
    ): (() => boolean) =>
    () =>
      current() === original &&
      original.captureSender(event) === contextId &&
      contextSelection?.isCurrent() === true;
}

export function withoutHash(value: string): string | null {
  try {
    const url = new URL(value);
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** Only the app's selected main frame may exercise configured backend handles. */
export function captureBackendSenderContext(
  event: IpcMainInvokeEvent,
  window: BrowserWindow | null,
  expectedRendererUrl: string,
  getActiveContextId: () => string
): string | null {
  if (!window || window.isDestroyed()) return null;
  const contents = window.webContents;
  const expected = withoutHash(expectedRendererUrl);
  if (
    !expected ||
    contents.isDestroyed() ||
    event.sender !== contents ||
    !event.senderFrame ||
    event.senderFrame !== contents.mainFrame ||
    withoutHash(event.senderFrame.url) !== expected ||
    withoutHash(contents.getURL()) !== expected
  )
    return null;
  return getActiveContextId();
}
