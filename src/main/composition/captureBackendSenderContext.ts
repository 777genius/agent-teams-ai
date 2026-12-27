import { createLogger } from '@shared/utils/logger';

import type { BrowserWindow, IpcMainInvokeEvent, WebFrameMain } from 'electron';

interface CapturedBackendSenderContext {
  readonly sender: IpcMainInvokeEvent['sender'];
  readonly contextId: string;
  readonly expectedRendererUrl: string;
  readonly frameProcessId: number;
  readonly frameRoutingId: number;
  readonly frameToken: string;
}

const capturedBackendSenderContexts = new WeakMap<
  IpcMainInvokeEvent,
  CapturedBackendSenderContext
>();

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

function matchesCapturedFrame(
  frame: WebFrameMain,
  captured: CapturedBackendSenderContext
): boolean {
  try {
    return (
      !frame.isDestroyed() &&
      frame.processId === captured.frameProcessId &&
      frame.routingId === captured.frameRoutingId &&
      frame.frameToken === captured.frameToken
    );
  } catch {
    return false;
  }
}

function sameFrameIds(frame: WebFrameMain, mainFrame: WebFrameMain): boolean {
  try {
    return (
      frame.processId === mainFrame.processId &&
      frame.routingId === mainFrame.routingId &&
      frame.frameToken === mainFrame.frameToken
    );
  } catch {
    return false;
  }
}

/**
 * Boolean equality witnesses only: no private URLs, project IDs or paths. `inFlight` separates a
 * request admitted before a reload/navigation (expected refusal of the old document) from a new
 * request; `frameIds` shows whether a refused new sender has the current main frame's identity.
 */
function describeBackendSenderRefusal(
  event: IpcMainInvokeEvent,
  window: BrowserWindow | null,
  expectedRendererUrl: string
): Record<string, boolean> | null {
  try {
    const contents = window && !window.isDestroyed() ? window.webContents : null;
    const captured = capturedBackendSenderContexts.get(event);
    const frame = captured ? contents?.mainFrame : event.senderFrame;
    return {
      windowAvailable: !!contents && !contents.isDestroyed(),
      mainSender: event.sender === contents,
      inFlight: !!captured,
      frameAvailable: !!frame && !frame.isDestroyed(),
      mainFrame:
        !!contents &&
        !!frame &&
        (captured ? matchesCapturedFrame(frame, captured) : frame === contents.mainFrame),
      frameIds:
        !!contents &&
        !!frame &&
        (captured
          ? matchesCapturedFrame(frame, captured)
          : sameFrameIds(frame, contents.mainFrame)),
      frameUrl: withoutHash(frame?.url ?? '') === withoutHash(expectedRendererUrl),
      contentsUrl:
        !!contents && withoutHash(contents.getURL()) === withoutHash(expectedRendererUrl),
    };
  } catch {
    /* An already destroyed frame remains refused. */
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
  try {
    if (!window || window.isDestroyed()) return null;
    const contents = window.webContents;
    const expected = withoutHash(expectedRendererUrl);
    if (!expected || contents.isDestroyed() || event.sender !== contents) return null;

    const mainFrame = contents.mainFrame;
    const captured = capturedBackendSenderContexts.get(event);
    if (captured) {
      if (
        captured.sender !== contents ||
        captured.expectedRendererUrl !== expected ||
        !matchesCapturedFrame(mainFrame, captured) ||
        withoutHash(mainFrame.url) !== expected ||
        withoutHash(contents.getURL()) !== expected ||
        getActiveContextId() !== captured.contextId
      )
        return null;
      return captured.contextId;
    }

    // Electron documents senderFrame as nullable after navigation or destruction. Read it once
    // while the invoke event is current, then retain immutable frame identity for later guards.
    const senderFrame = event.senderFrame;
    if (
      !senderFrame ||
      senderFrame !== mainFrame ||
      senderFrame.isDestroyed() ||
      withoutHash(senderFrame.url) !== expected ||
      withoutHash(contents.getURL()) !== expected
    )
      return null;

    const contextId = getActiveContextId();
    capturedBackendSenderContexts.set(event, {
      sender: contents,
      contextId,
      expectedRendererUrl: expected,
      frameProcessId: senderFrame.processId,
      frameRoutingId: senderFrame.routingId,
      frameToken: senderFrame.frameToken,
    });
    return contextId;
  } catch {
    return null;
  }
}

/** Capture the selected sender and report refusals without private URL or path fields. */
export function createBackendSenderContextCapture(options: {
  getMainWindow(): BrowserWindow | null;
  expectedRendererUrl: string;
  getActiveContextId(): string;
}): (event: IpcMainInvokeEvent) => string | null {
  // Once per distinct boolean shape (finite): an expected in-flight refusal after a reload must
  // not hide a later refusal of a new sender.
  const reportedShapes = new Set<string>();
  return (event) => {
    const window = options.getMainWindow();
    const context = captureBackendSenderContext(
      event,
      window,
      options.expectedRendererUrl,
      options.getActiveContextId
    );
    if (context === null) {
      const refusal = describeBackendSenderRefusal(event, window, options.expectedRendererUrl);
      const shape = JSON.stringify(refusal);
      if (refusal && !reportedShapes.has(shape)) {
        reportedShapes.add(shape);
        try {
          createLogger('IPC:AgentBackend').warn('Captured backend sender refused', refusal);
        } catch {
          /* Diagnostics cannot change a fail-closed refusal. */
        }
      }
    }
    return context;
  };
}
