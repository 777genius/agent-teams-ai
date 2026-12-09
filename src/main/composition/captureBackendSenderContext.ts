import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';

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
