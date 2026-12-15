import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { captureRendererLoadFailure } from '@main/sentry';
import { loadDevDesktopRenderer, loadPackagedDesktopRenderer } from '@main/utils/loadDesktopRenderer';
import { resolveRendererEntry } from '@main/utils/rendererEntry';

vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('@main/sentry', () => ({ captureRendererLoadFailure: vi.fn() }));

describe('Desktop renderer load retains the PR Monitor sender binding', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('binds the exact dev URL before loadURL', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:12345');
    const events: string[] = [];
    const window = {
      loadURL: vi.fn((url: string) => {
        events.push('load:' + url);
        return Promise.resolve();
      }),
      loadFile: vi.fn(() => Promise.resolve()),
    };
    loadDevDesktopRenderer(window, { warn: vi.fn(), error: vi.fn() }, (url) => {
      events.push('bind:' + url);
    });
    expect(events).toEqual(['bind:http://localhost:12345', 'load:http://localhost:12345']);
    expect(window.loadFile).not.toHaveBeenCalled();
  });

  it('binds the exact packaged entry before loading and reports its original failure', async () => {
    const entry = resolveRendererEntry(resolve('TEST-renderer-main'));
    const error = Object.assign(new Error('TEST original load failure'), { errno: -6 });
    const events: string[] = [];
    const window = {
      loadURL: vi.fn(() => Promise.resolve()),
      loadFile: vi.fn((path: string) => {
        events.push('load:' + path);
        return Promise.reject(error);
      }),
    };
    const logger = { warn: vi.fn(), error: vi.fn() };
    loadPackagedDesktopRenderer(window, entry, logger, (url) => {
      events.push('bind:' + url);
    });
    expect(events).toEqual(['bind:' + pathToFileURL(entry.filePath).href, 'load:' + entry.filePath]);
    expect(window.loadURL).not.toHaveBeenCalled();
    await Promise.resolve();
    const diagnostics = entry.diagnostics(true, error);
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to load renderer entry HTML:',
      error,
      diagnostics
    );
    expect(captureRendererLoadFailure).toHaveBeenCalledWith(error, 'renderer_load_file', diagnostics);
  });

  it('does not publish a URL or load an unselected packaged renderer', () => {
    const window = { loadURL: vi.fn(), loadFile: vi.fn() };
    const bind = vi.fn();
    const logger = { warn: vi.fn(), error: vi.fn() };
    loadPackagedDesktopRenderer(window, undefined, logger, bind);
    expect(bind).not.toHaveBeenCalled();
    expect(window.loadURL).not.toHaveBeenCalled();
    expect(window.loadFile).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
