import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (info: unknown) => void>(),
  fetch: vi.fn(),
  send: vi.fn(),
  appVersion: '2.18.0-beta.1',
}));

vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => fixture.appVersion },
  net: { fetch: fixture.fetch },
}));
vi.mock('electron-updater', () => ({
  default: {
    autoUpdater: {
      on: (event: string, handler: (info: unknown) => void) => {
        fixture.handlers.set(event, handler);
      },
    },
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
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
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
    vi.clearAllMocks();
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
});
