import { createLogger } from '@shared/utils/logger';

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

/** Boolean equality witnesses only: no private URLs, project IDs or paths. */
export function reportBackendSenderRefusal(
  event: IpcMainInvokeEvent,
  window: BrowserWindow | null,
  expectedRendererUrl: string
): void {
  try {
    const contents = window && !window.isDestroyed() ? window.webContents : null;
    createLogger('IPC:AgentBackend').warn('Captured backend sender refused', {
      windowAvailable: !!contents && !contents.isDestroyed(),
      mainSender: event.sender === contents,
      frameAvailable: !!event.senderFrame,
      mainFrame: !!contents && event.senderFrame === contents.mainFrame,
      frameUrl: withoutHash(event.senderFrame?.url ?? '') === withoutHash(expectedRendererUrl),
      contentsUrl:
        !!contents && withoutHash(contents.getURL()) === withoutHash(expectedRendererUrl),
    });
  } catch {
    /* An already destroyed frame remains refused. */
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

/** Capture the selected sender and report a refusal once without private URL or path fields. */
export function createBackendSenderContextCapture(options: {
  getMainWindow(): BrowserWindow | null;
  expectedRendererUrl: string;
  getActiveContextId(): string;
}): (event: IpcMainInvokeEvent) => string | null {
  let reportedSenderRefusal = false;
  return (event) => {
    const window = options.getMainWindow();
    const context = captureBackendSenderContext(
      event,
      window,
      options.expectedRendererUrl,
      options.getActiveContextId
    );
    if (context === null && !reportedSenderRefusal) {
      reportedSenderRefusal = true;
      reportBackendSenderRefusal(event, window, options.expectedRendererUrl);
    }
    return context;
  };
}
