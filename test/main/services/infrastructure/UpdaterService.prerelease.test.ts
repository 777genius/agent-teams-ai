import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (info: unknown) => void>(),
  releaseList: [] as Array<{
    tag_name: string;
    prerelease: boolean;
    draft: boolean;
    body: string;
  }>,
  fetch: vi.fn(),
  send: vi.fn(),
  appVersion: '2.18.0-beta.1',
  autoUpdater: {
    allowPrerelease: false,
    allowDowngrade: false,
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    setFeedURL: vi.fn(),
  },
}));

vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => fixture.appVersion },
  net: { fetch: fixture.fetch },
}));
vi.mock('electron-updater', () => ({
  default: {
    autoUpdater: Object.assign(fixture.autoUpdater, {
      on: (event: string, handler: (info: unknown) => void) => {
        fixture.handlers.set(event, handler);
      },
    }),
  },
}));
vi.mock('@main/utils/safeWebContentsSend', () => ({ safeSendToRenderer: fixture.send }));
vi.mock('@shared/utils/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { UpdaterService } from '@main/services/infrastructure/UpdaterService';

function macFeed(version: string): string {
  return [
    `version: ${version}`,
    'files:',
    ...['arm64-mac.zip', 'arm64.dmg', 'x64-mac.zip', 'x64.dmg'].map(
      (artifact) => `  - url: Agent.Teams.AI-${version}-${artifact}`
    ),
  ].join('\n');
}

function stubCandidate(version: string, body: string, prerelease: boolean): void {
  fixture.fetch.mockImplementation((url: string) => {
    const target = String(url);
    if (target.endsWith('/releases/latest')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ tag_name: `v${version}`, prerelease, draft: false, body }),
        text: () => Promise.resolve(''),
      });
    }
    if (target.includes('/releases/tags/')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ tag_name: `v${version}`, prerelease, body }),
        text: () => Promise.resolve(''),
      });
    }
    if (target.endsWith('.yml')) {
      return Promise.resolve({ ok: true, text: () => Promise.resolve(macFeed(version)) });
    }
    if (target.includes('/releases?')) {
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve([
            { tag_name: `v${version}`, prerelease, draft: false, body },
            ...fixture.releaseList,
          ]),
      });
    }
    return Promise.resolve({
      ok: true,
      text: () => Promise.resolve(''),
      json: () => Promise.resolve({}),
    });
  });
}

function announce(version: string, releaseName = `v${version}`): void {
  fixture.handlers.get('update-available')?.({ version, releaseName, releaseNotes: null });
}

describe('UpdaterService prerelease channel', () => {
  beforeEach(() => {
    fixture.handlers.clear();
    fixture.appVersion = '2.18.0-beta.1';
    fixture.releaseList = [];
    vi.clearAllMocks();
    fixture.autoUpdater.allowPrerelease = false;
    fixture.autoUpdater.allowDowngrade = false;
    fixture.autoUpdater.checkForUpdates.mockResolvedValue(undefined);
    fixture.autoUpdater.downloadUpdate.mockResolvedValue(undefined);
    fixture.autoUpdater.quitAndInstall.mockReset();
    fixture.autoUpdater.setFeedURL.mockReset();
    new UpdaterService();
  });

  it('offers the next prerelease to a prerelease install', async () => {
    stubCandidate('2.18.0-beta.2', 'Beta 2 notes.', true);
    announce('2.18.0-beta.2');

    await vi.waitFor(() => {
      expect(fixture.send).toHaveBeenCalledWith(
        null,
        'updater:status',
        expect.objectContaining({
          type: 'available',
          version: '2.18.0-beta.2',
          releaseNotes: 'Beta 2 notes.',
        })
      );
    });
  });

  it('graduates a prerelease install to the matching stable release', async () => {
    stubCandidate('2.18.0', 'Stable notes.', false);
    announce('2.18.0');

    await vi.waitFor(() => {
      expect(fixture.send).toHaveBeenCalledWith(
        null,
        'updater:status',
        expect.objectContaining({
          type: 'available',
          version: '2.18.0',
          releaseNotes: 'Stable notes.',
        })
      );
    });
  });

  it('keeps a stable install off prerelease releases', async () => {
    fixture.appVersion = '2.18.0';
    stubCandidate('2.18.1-beta.1', 'Beta notes.', true);
    announce('2.18.1-beta.1');

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.fetch).not.toHaveBeenCalled();
    expect(fixture.send).not.toHaveBeenCalled();
  });

  it('keeps a stable install off beta versions published as normal releases', async () => {
    fixture.appVersion = '2.18.0';
    stubCandidate('2.18.1-beta.1', 'Beta notes.', false);
    announce('2.18.1-beta.1');

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fixture.send).not.toHaveBeenCalled();
  });

  it('switches an RC install to the stable channel when it can graduate', async () => {
    fixture.appVersion = '2.18.0-rc.1';
    fixture.autoUpdater.allowPrerelease = true;
    stubCandidate('2.18.0', 'Stable notes.', false);
    const service = new UpdaterService();
    await service.checkForUpdates();
    expect(fixture.autoUpdater.allowPrerelease).toBe(false);
    expect(fixture.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('keeps a prerelease install on its channel when no newer stable exists', async () => {
    fixture.appVersion = '2.20.0-beta.1';
    stubCandidate('2.19.0', 'Older stable notes.', false);
    const service = new UpdaterService();
    await service.checkForUpdates();
    expect(fixture.autoUpdater.allowPrerelease).toBe(true);
  });

  it('rolls a prerelease install back to the latest stable release', async () => {
    stubCandidate('2.18.0', 'Stable notes.', false);
    fixture.autoUpdater.checkForUpdates.mockImplementationOnce(() => {
      announce('2.18.0');
      return Promise.resolve();
    });
    fixture.autoUpdater.downloadUpdate.mockImplementationOnce(() => {
      fixture.handlers.get('update-downloaded')?.({ version: '2.18.0' });
      return Promise.resolve();
    });
    const service = new UpdaterService();
    await service.rollbackToStable();

    await vi.waitFor(() => expect(fixture.autoUpdater.downloadUpdate).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(fixture.send).toHaveBeenCalledWith(
        null,
        'updater:status',
        expect.objectContaining({ type: 'available', version: '2.18.0' })
      )
    );
    await vi.waitFor(() =>
      expect(fixture.send).toHaveBeenCalledWith(
        null,
        'updater:status',
        expect.objectContaining({ type: 'downloaded', version: '2.18.0' })
      )
    );

    await service.quitAndInstall();
    expect(fixture.autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('keeps a completed rollback installable across a later periodic no-update result', async () => {
    stubCandidate('2.18.0', 'Stable notes.', false);
    fixture.autoUpdater.checkForUpdates.mockImplementationOnce(() => {
      announce('2.18.0');
      return Promise.resolve();
    });
    fixture.autoUpdater.downloadUpdate.mockImplementationOnce(() => {
      fixture.handlers.get('update-downloaded')?.({ version: '2.18.0' });
      return Promise.resolve();
    });
    const service = new UpdaterService();
    await service.rollbackToStable();
    await vi.waitFor(() =>
      expect(fixture.send).toHaveBeenCalledWith(
        null,
        'updater:status',
        expect.objectContaining({ type: 'downloaded', version: '2.18.0' })
      )
    );

    fixture.send.mockClear();
    fixture.autoUpdater.checkForUpdates.mockImplementationOnce(() => {
      fixture.handlers.get('update-not-available')?.({});
      return Promise.resolve();
    });
    await service.checkForUpdates();
    expect(fixture.send).not.toHaveBeenCalledWith(
      null,
      'updater:status',
      expect.objectContaining({ operation: 'rollback', type: 'error' })
    );

    await service.quitAndInstall();
    expect(fixture.autoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('rolls back to the newest stable release when the latest release is a beta tag', async () => {
    fixture.appVersion = '2.20.0-beta.1';
    fixture.fetch.mockImplementation((url: string) => {
      const target = String(url);
      if (target.includes('/releases?')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve([
              { tag_name: 'v2.20.0-beta.2', prerelease: false, draft: false, body: 'Beta.' },
              { tag_name: 'v2.19.1', prerelease: false, draft: false, body: '[skip-updater]' },
              { tag_name: 'v2.19.0', prerelease: false, draft: false, body: 'Stable notes.' },
              { tag_name: 'v2.18.7', prerelease: false, draft: false, body: 'Older notes.' },
            ]),
        });
      }
      if (target.includes('/releases/tags/v2.19.0')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              tag_name: 'v2.19.0',
              prerelease: false,
              draft: false,
              body: 'Stable notes.',
            }),
          text: () => Promise.resolve(''),
        });
      }
      if (target.endsWith('.yml')) {
        return Promise.resolve({ ok: true, text: () => Promise.resolve(macFeed('2.19.0')) });
      }
      return Promise.resolve({ ok: true, text: () => Promise.resolve('') });
    });
    fixture.autoUpdater.checkForUpdates.mockImplementationOnce(() => {
      announce('2.19.0');
      return Promise.resolve();
    });
    const service = new UpdaterService();
    await service.rollbackToStable();

    await vi.waitFor(() =>
      expect(fixture.send).toHaveBeenCalledWith(
        null,
        'updater:status',
        expect.objectContaining({ type: 'available', version: '2.19.0' })
      )
    );
    expect(fixture.autoUpdater.setFeedURL).toHaveBeenCalledWith({
      provider: 'generic',
      url: 'https://github.com/777genius/agent-teams-ai/releases/download/v2.19.0',
    });
  });

  it('reports rollback requests made during another update operation', async () => {
    stubCandidate('2.18.0', 'Stable notes.', false);
    let reject!: (error: Error) => void;
    fixture.autoUpdater.checkForUpdates.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, rejectPromise) => {
          reject = rejectPromise;
        })
    );
    const service = new UpdaterService();
    const running = service.checkForUpdates();
    await vi.waitFor(() => expect(fixture.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1));
    await service.rollbackToStable();
    expect(fixture.send).toHaveBeenCalledWith(null, 'updater:status', {
      type: 'error',
      operation: 'rollback',
      error: 'Another update operation is in progress.',
    });
    reject(new Error('ECONNRESET'));
    await running;
  });

  it('clears rollback state when no stable release is offered', async () => {
    stubCandidate('2.18.0', 'Stable notes.', false);
    fixture.autoUpdater.checkForUpdates.mockImplementationOnce(() => {
      fixture.handlers.get('update-not-available')?.({});
      return Promise.resolve();
    });
    const service = new UpdaterService();
    await service.rollbackToStable();
    expect(fixture.send).toHaveBeenCalledWith(null, 'updater:status', {
      type: 'error',
      operation: 'rollback',
      error: 'No stable release is available for rollback.',
    });
    expect(fixture.autoUpdater.allowDowngrade).toBe(false);
  });

  it('refuses rollback on stable installs', async () => {
    fixture.appVersion = '2.18.0';
    const service = new UpdaterService();
    await service.rollbackToStable();
    expect(fixture.autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(fixture.send).toHaveBeenCalledWith(null, 'updater:status', {
      type: 'error',
      operation: 'rollback',
      error: 'Rollback is only available for pre-release versions.',
    });
  });
});
