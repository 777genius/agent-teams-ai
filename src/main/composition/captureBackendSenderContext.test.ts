// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { captureBackendSenderContext } from './captureBackendSenderContext';

import type { BrowserWindow, IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron';

const rendererUrl = 'file:///agent-teams/index.html';

function createFixture() {
  const state = {
    contextId: 'project-a',
    contentsDestroyed: false,
    frameDestroyed: false,
    frameToken: 'frame-token-a',
    frameUrl: rendererUrl,
    contentsUrl: rendererUrl,
    senderFrameAvailable: true,
    throwOnSenderFrameRead: false,
    senderFrameReads: 0,
  };
  const frame = {
    processId: 41,
    routingId: 7,
    get frameToken() {
      return state.frameToken;
    },
    get url() {
      return state.frameUrl;
    },
    isDestroyed: () => state.frameDestroyed,
  } as unknown as WebFrameMain;
  const contents = {
    get mainFrame() {
      return frame;
    },
    getURL: () => state.contentsUrl,
    isDestroyed: () => state.contentsDestroyed,
  } as unknown as WebContents;
  const window = {
    webContents: contents,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const event = { sender: contents } as IpcMainInvokeEvent;
  Object.defineProperty(event, 'senderFrame', {
    configurable: true,
    get() {
      state.senderFrameReads += 1;
      if (state.throwOnSenderFrameRead) throw new Error('senderFrame was retired');
      return state.senderFrameAvailable ? frame : null;
    },
  });
  const capture = () =>
    captureBackendSenderContext(event, window, rendererUrl, () => state.contextId);

  return { state, capture };
}

describe('captureBackendSenderContext', () => {
  it('retains immutable frame identity after Electron retires senderFrame', () => {
    const fixture = createFixture();

    expect(fixture.capture()).toBe('project-a');
    expect(fixture.state.senderFrameReads).toBe(1);

    fixture.state.throwOnSenderFrameRead = true;
    expect(fixture.capture()).toBe('project-a');
    expect(fixture.state.senderFrameReads).toBe(1);
  });

  it('keeps same-document hash navigation within the captured document', () => {
    const fixture = createFixture();

    expect(fixture.capture()).toBe('project-a');
    fixture.state.frameUrl = `${rendererUrl}#teams`;
    fixture.state.contentsUrl = `${rendererUrl}#teams`;

    expect(fixture.capture()).toBe('project-a');
  });

  it('refuses an active project context change', () => {
    const fixture = createFixture();

    expect(fixture.capture()).toBe('project-a');
    fixture.state.contextId = 'project-b';

    expect(fixture.capture()).toBeNull();
  });

  it('refuses a new main-frame document even when its URL is unchanged', () => {
    const fixture = createFixture();

    expect(fixture.capture()).toBe('project-a');
    fixture.state.frameToken = 'frame-token-b';

    expect(fixture.capture()).toBeNull();
  });

  it('refuses a destroyed captured frame', () => {
    const fixture = createFixture();

    expect(fixture.capture()).toBe('project-a');
    fixture.state.frameDestroyed = true;

    expect(fixture.capture()).toBeNull();
  });

  it('requires a live main sender frame for the initial capture', () => {
    const fixture = createFixture();
    fixture.state.senderFrameAvailable = false;

    expect(fixture.capture()).toBeNull();
    expect(fixture.state.senderFrameReads).toBe(1);
  });
});
