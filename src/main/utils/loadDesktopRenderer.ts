import { pathToFileURL } from 'node:url';

import { app } from 'electron';

import { captureRendererLoadFailure } from '../sentry';
import { getDevRendererLocation } from './rendererLocation';

import type { RendererEntry } from './rendererEntry';
import type { Logger } from '@shared/utils/logger';
import type { BrowserWindow } from 'electron';

/** Publish the exact trusted renderer URL before initiating the existing window load. */
export function loadDesktopRenderer(
  window: Pick<BrowserWindow, 'loadURL' | 'loadFile'>,
  isDev: boolean,
  rendererEntry: RendererEntry | undefined,
  logger: Pick<Logger, 'warn' | 'error'>,
  setRendererUrl: (url: string) => void
): void {
  // Load the renderer
  if (isDev) {
    // electron-vite may move the dev server off 5173 if it's already taken.
    // Always prefer the URL it provides via env; fallback to the default port.
    const { configured, url: devUrl } = getDevRendererLocation(process.env);
    if (!configured) {
      logger.warn(
        `[dev] renderer dev server URL env not set; falling back to ${devUrl}. ` +
          `If you see "Port 5173 is in use" in the terminal, the UI may appear stuck until this is fixed.`
      );
    } else {
      logger.warn(`[dev] loading renderer from ${devUrl}`);
    }
    setRendererUrl(devUrl);
    void window.loadURL(devUrl);
  } else if (rendererEntry) {
    setRendererUrl(pathToFileURL(rendererEntry.filePath).href);
    void window.loadFile(rendererEntry.filePath).catch((error: unknown) => {
      const diagnostics = rendererEntry.diagnostics(app.isPackaged, error);
      logger.error('Failed to load renderer entry HTML:', error, diagnostics);
      captureRendererLoadFailure(error, 'renderer_load_file', diagnostics);
    });
  }
}
