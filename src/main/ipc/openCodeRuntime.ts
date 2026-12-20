import { isAbsolute } from 'node:path';

import {
  getLatestQualifiedOpenCodeV2Version,
  getOpenCodeV2EngineVersion,
} from '@features/opencode-compatibility';
import {
  isSupportedDefaultHostOpenCodeVersion,
  parseOpenCodeInstallOptions,
} from '@features/opencode-runtime-installer';
import { createCapturedOpenCodeRuntimeInstaller } from '@features/opencode-runtime-installer/main';
import { isCapturedOpenCodeV1Runtime } from '@features/runtime-provider-management';
import {
  OPENCODE_RUNTIME_GET_STATUS,
  OPENCODE_RUNTIME_INSTALL,
  OPENCODE_RUNTIME_INVALIDATE_STATUS,
  // eslint-disable-next-line boundaries/element-types -- IPC channel constants shared between main and preload
} from '@preload/constants/ipcChannels';
import { getErrorMessage } from '@shared/utils/errorHandling';
import { createLogger } from '@shared/utils/logger';

import {
  captureDesktopRuntimeInstallation,
  captureDesktopRuntimeSources,
  captureDesktopStatusRequest,
  getDesktopProviderStatusPort,
} from './agentBackend';

import type { OpenCodeRuntimeInstallerService } from '../services';
import type {
  IpcResult,
  OpenCodeRuntimeStatus,
  OpenCodeRuntimeStatusRequestOptions,
} from '@shared/types';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';

const logger = createLogger('IPC:openCodeRuntime');

let service: OpenCodeRuntimeInstallerService | null = null;
let capturedInstaller: ReturnType<typeof createCapturedOpenCodeRuntimeInstaller> | null = null;

export function initializeOpenCodeRuntimeHandlers(
  openCodeRuntimeService: OpenCodeRuntimeInstallerService
): void {
  service = openCodeRuntimeService;
  capturedInstaller = createCapturedOpenCodeRuntimeInstaller({
    install: (options) => openCodeRuntimeService.install(options, 'captured-host'),
    getReadinessStatus: () => openCodeRuntimeService.getReadinessStatus('captured-host'),
  });
}

export function registerOpenCodeRuntimeHandlers(ipcMain: IpcMain): void {
  ipcMain.handle(OPENCODE_RUNTIME_GET_STATUS, handleGetStatus);
  ipcMain.handle(OPENCODE_RUNTIME_INSTALL, handleInstall);
  ipcMain.handle(OPENCODE_RUNTIME_INVALIDATE_STATUS, handleInvalidateStatus);
  logger.info('OpenCode runtime handlers registered');
}

export function removeOpenCodeRuntimeHandlers(ipcMain: IpcMain): void {
  ipcMain.removeHandler(OPENCODE_RUNTIME_GET_STATUS);
  ipcMain.removeHandler(OPENCODE_RUNTIME_INSTALL);
  ipcMain.removeHandler(OPENCODE_RUNTIME_INVALIDATE_STATUS);
  logger.info('OpenCode runtime handlers removed');
}

function requireService(): OpenCodeRuntimeInstallerService {
  if (!service) {
    throw new Error('OpenCode runtime installer service is not initialized');
  }
  return service;
}

async function handleGetStatus(
  _event: IpcMainInvokeEvent,
  input?: unknown
): Promise<IpcResult<OpenCodeRuntimeStatus>> {
  try {
    const options = parseStatusOptions(input);
    const native = getDesktopProviderStatusPort();
    if (!native) {
      if (options?.connectionContextToken !== undefined)
        throw new Error('Selected OpenCode account is unavailable');
      return { success: true, data: await requireService().getStatus() };
    }
    const current = captureDesktopStatusRequest(_event);
    if (!current?.() || !native.readOpenCodeRuntimeStatus)
      return { success: false, error: 'Native runtime status request is not authorized' };
    const installation = await captureDesktopRuntimeInstallation(
      _event,
      'opencode',
      options?.connectionContextToken === undefined && options?.projectPath === undefined
        ? undefined
        : options
    );
    if (options?.connectionContextToken !== undefined && installation.kind !== 'captured')
      throw new Error('Selected OpenCode account is unavailable');
    if (installation.kind === 'package-only' || installation.kind === 'support-only') {
      const status = await requireService().getReadinessStatus('captured-host');
      if (!installation.isCurrent()) throw new Error('Native runtime status context changed');
      return {
        success: true,
        data:
          installation.kind === 'support-only'
            ? supportOnlyStatus(status)
            : packageOnlyStatus(status),
      };
    }
    // Status and V2 maintenance read the same account, even when several accounts are connected.
    const token = installation.kind === 'captured' ? await installation.readAccount() : undefined;
    const readOptions =
      token === undefined ? options : { ...options, connectionContextToken: token };
    const captured = await (readOptions === undefined
      ? native.readOpenCodeRuntimeStatus()
      : native.readOpenCodeRuntimeStatus(readOptions));
    if (!current()) return { success: false, error: 'Native runtime status context changed' };
    if (captured === null)
      return { success: false, error: 'Native runtime status could not be confirmed' };
    const status = captured;
    if (!current()) return { success: false, error: 'Native runtime status context changed' };
    const result = await withCliMaintenance(_event, current, status, readOptions);
    if (!current()) return { success: false, error: 'Native runtime status context changed' };
    return { success: true, data: result };
  } catch (error) {
    const message = getErrorMessage(error);
    logger.error('Error in openCodeRuntime:getStatus:', message);
    return { success: false, error: message };
  }
}

function parseStatusOptions(input: unknown): OpenCodeRuntimeStatusRequestOptions | undefined {
  if (input === undefined) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Invalid OpenCode status context');
  const row = input as Record<string, unknown>;
  if (
    Object.keys(row).some((key) => !['projectPath', 'connectionContextToken'].includes(key)) ||
    (row.projectPath !== undefined &&
      row.projectPath !== null &&
      (typeof row.projectPath !== 'string' ||
        row.projectPath.length > 8192 ||
        row.projectPath.includes('\0') ||
        !isAbsolute(row.projectPath))) ||
    (row.connectionContextToken !== undefined &&
      (typeof row.connectionContextToken !== 'string' ||
        row.connectionContextToken.length < 1 ||
        row.connectionContextToken.length > 256 ||
        row.connectionContextToken.includes('\0')))
  )
    throw new Error('Invalid OpenCode status context');
  return {
    ...(row.projectPath === undefined ? {} : { projectPath: row.projectPath }),
    ...(row.connectionContextToken === undefined
      ? {}
      : { connectionContextToken: row.connectionContextToken }),
  };
}

function supportOnlyStatus(status: OpenCodeRuntimeStatus): OpenCodeRuntimeStatus {
  if (!status.installed || !status.version || !getOpenCodeV2EngineVersion(status.version))
    throw new Error(
      'The selected OpenCode V2 installation changed. Restart the app before retrying.'
    );
  if (status.state === 'failed') return status;
  if (status.v2Support === 'required') return { ...status, state: 'idle' };
  return {
    ...status,
    state: 'failed',
    error: 'OpenCode support is installed. Restart the app to make it available for teams.',
  };
}

function packageOnlyStatus(status: OpenCodeRuntimeStatus): OpenCodeRuntimeStatus {
  if (!status.installed || status.state === 'failed') return status;
  if (status.version && getOpenCodeV2EngineVersion(status.version))
    return supportOnlyStatus(status);
  const supported = status.version && isSupportedDefaultHostOpenCodeVersion(status.version);
  return {
    ...status,
    state: 'failed',
    error: supported
      ? 'OpenCode is installed locally. Restart the app to make it available for teams.'
      : `OpenCode ${status.version ?? ''} is installed, but this app does not support this version for teams. Update the app before launching with it.`,
  };
}

/** Optional maintenance is observed beside the same original engine, never as its replacement. */
async function withCliMaintenance(
  event: IpcMainInvokeEvent,
  current: () => boolean,
  status: OpenCodeRuntimeStatus,
  options?: OpenCodeRuntimeStatusRequestOptions
): Promise<OpenCodeRuntimeStatus> {
  const v2Engine =
    status.installed &&
    status.state === 'ready' &&
    status.v2Support === 'ready' &&
    status.sourceRevision
      ? status.engineVersion
      : undefined;
  const generation = v2Engine
    ? 'v2'
    : isCapturedOpenCodeV1Runtime(status) && status.sourceRevision
      ? 'v1'
      : undefined;
  if (!generation) return status;
  const sources = await captureDesktopRuntimeSources(event, 'opencode', undefined, options);
  if (!current()) throw new Error('Native runtime status context changed');
  if (!sources) return status;
  const original = await sources.current();
  if (!current()) throw new Error('Native runtime status context changed');
  if (
    original.revision !== status.sourceRevision ||
    original.nativeGeneration !== generation ||
    (v2Engine !== undefined && original.engineVersion !== v2Engine)
  )
    throw new Error('Native runtime selection changed');
  if (
    original.cliVersion !== undefined ||
    (v2Engine
      ? original.configurationCurrent !== true ||
        getLatestQualifiedOpenCodeV2Version(process.platform, process.arch) !== v2Engine
      : original.configurationCurrent === false)
  )
    return status;
  const identity = (selection: typeof original) => [
    selection.sourceId,
    selection.revision,
    selection.profileId,
    selection.configRevision,
    selection.sourceKind,
    selection.nativeGeneration,
    selection.cliVersion,
    selection.engineVersion,
    selection.configurationCurrent,
    selection.preferencesDigest,
  ];
  const retained = identity(original);
  let stock: OpenCodeRuntimeStatus | undefined;
  try {
    stock = await requireService().getReadinessStatus('captured-host');
  } catch {
    // An optional CLI discovery failure does not alter the original engine evidence.
  }
  const observed = identity(await sources.current());
  if (!current()) throw new Error('Native runtime status context changed');
  if (observed.some((value, index) => value !== retained[index]))
    throw new Error('Native runtime selection changed');
  if (
    stock?.installed === false &&
    stock.source === 'missing' &&
    stock.state === 'idle' &&
    !stock.ignoredOverride
  )
    return {
      ...status,
      cliMaintenance: v2Engine
        ? { generation: 'v2', kind: 'missing', engineVersion: v2Engine }
        : { generation: 'v1', kind: 'missing' },
    };
  if (
    v2Engine &&
    stock?.installed &&
    ['app-managed', 'path', 'override'].includes(stock.source) &&
    stock.version &&
    getOpenCodeV2EngineVersion(stock.version) === v2Engine &&
    stock.compatibleV2Version === v2Engine &&
    ((stock.state === 'idle' && stock.v2Support === 'required') ||
      (stock.state === 'ready' && stock.v2Support === 'ready'))
  )
    return {
      ...status,
      cliMaintenance: {
        generation: 'v2',
        kind: 'installed',
        cliVersion: stock.version,
        engineVersion: v2Engine,
        support: stock.v2Support,
      },
    };
  return status;
}

async function handleInstall(
  _event: IpcMainInvokeEvent,
  options?: unknown
): Promise<IpcResult<OpenCodeRuntimeStatus>> {
  try {
    if (
      options !== undefined &&
      (!options || typeof options !== 'object' || Array.isArray(options))
    )
      throw new Error('Invalid OpenCode installation options');
    const { projectPath, connectionContextToken, ...nativeOptions } = (options ?? {}) as Record<
      string,
      unknown
    >;
    const context = parseStatusOptions({ projectPath, connectionContextToken });
    const validated = parseOpenCodeInstallOptions(nativeOptions);
    const scoped = context?.projectPath != null || context?.connectionContextToken !== undefined;
    const installation = await captureDesktopRuntimeInstallation(
      _event,
      'opencode',
      scoped ? context : undefined
    );
    if (scoped && installation.kind !== 'captured')
      throw new Error('Selected OpenCode runtime is unavailable');
    if (installation.kind === 'support-only') {
      if (validated.supportOnly !== true || validated.generation !== 'v2')
        throw new Error('Install OpenCode V2 support before starting teams.');
      if (!installation.isCurrent()) throw new Error('Runtime installation context changed');
      const status = await requireService().install(validated, 'desktop-support');
      if (!installation.isCurrent()) throw new Error('Runtime installation context changed');
      return { success: true, data: supportOnlyStatus(status) };
    }
    if (installation.kind === 'package-only') {
      if (!installation.isCurrent()) throw new Error('Runtime installation context changed');
      const supportOnly = validated.generation === 'v2' && validated.supportOnly === true;
      const status = await requireService().install(
        validated,
        supportOnly ? 'desktop-support' : 'desktop-bootstrap'
      );
      if (!installation.isCurrent()) throw new Error('Runtime installation context changed');
      return {
        success: true,
        data: supportOnly ? supportOnlyStatus(status) : packageOnlyStatus(status),
      };
    }
    return {
      success: true,
      data:
        installation.kind === 'captured'
          ? await capturedInstaller!.install(await installation.captureSources(), validated)
          : await requireService().install(validated),
    };
  } catch (error) {
    const message = getErrorMessage(error);
    logger.error('Error in openCodeRuntime:install:', message);
    return { success: false, error: message };
  }
}

async function handleInvalidateStatus(
  _event: IpcMainInvokeEvent,
  mode?: unknown
): Promise<IpcResult<void>> {
  try {
    if (mode !== undefined && mode !== 'cache-only')
      throw new Error('Invalid OpenCode status invalidation mode');
    if (mode === 'cache-only') {
      const native = getDesktopProviderStatusPort();
      const current = native ? captureDesktopStatusRequest(_event) : undefined;
      if (native && !current?.())
        throw new Error('Native runtime status request is not authorized');
      requireService().invalidateStatusCache();
      if (native && !current?.()) throw new Error('Native runtime status context changed');
      return { success: true, data: undefined };
    }
    requireService().invalidateStatusCache();
    const installation = await captureDesktopRuntimeInstallation(_event, 'opencode');
    if (installation.kind === 'captured') {
      const status = await capturedInstaller!.selectInstalled(await installation.captureSources());
      if (status.state !== 'ready')
        throw new Error(status.error ?? 'OpenCode selection could not be confirmed.');
    } else if (installation.kind === 'package-only' && installation.initializeFirstSelection) {
      const status = await requireService().getReadinessStatus('captured-host');
      if (!installation.isCurrent()) throw new Error('Native runtime status context changed');
      const supported =
        status.version &&
        (isSupportedDefaultHostOpenCodeVersion(status.version) ||
          (getOpenCodeV2EngineVersion(status.version) &&
            getLatestQualifiedOpenCodeV2Version(process.platform, process.arch) &&
            status.v2Support === 'ready'));
      if (status.installed && status.state === 'ready' && supported)
        await installation.initializeFirstSelection();
      if (!installation.isCurrent()) throw new Error('Native runtime status context changed');
    }
    return { success: true, data: undefined };
  } catch (error) {
    const message = getErrorMessage(error);
    logger.error('Error in openCodeRuntime:invalidateStatus:', message);
    return { success: false, error: message };
  }
}
