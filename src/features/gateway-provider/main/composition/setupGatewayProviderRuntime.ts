import { registerGatewayProviderIpc } from '../adapters/input/registerGatewayProviderIpc';

import {
  createGatewayProviderFeature,
  type GatewayProviderFeatureFacade,
} from './createGatewayProviderFeature';

import type { GatewayModelUsage, GatewayUsageSourceInfo } from '../../core/application/usage';
import type { GatewayTeamNameResolver } from '../adapters/input/registerGatewayProviderIpc';
import type { GatewayProviderServiceDeps } from '../application/GatewayProviderService';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import type { IpcMain } from 'electron';

export interface GatewayProviderUsageAdapter {
  listSources(): Promise<GatewayUsageSourceInfo[]>;
  readUsageDay(gatewayUsageRef: string, day: string): Promise<GatewayModelUsage[]>;
}

export interface GatewayProviderRuntime {
  feature: GatewayProviderFeatureFacade;
  /** Structurally matches the token-usage `gatewayUsage` port without a feature-to-feature import. */
  gatewayUsage: GatewayProviderUsageAdapter;
  withDraftOwner: ReturnType<typeof registerGatewayProviderIpc>;
}

export function setupGatewayProviderRuntime(options: {
  ipcMain: IpcMain;
  storePath: string;
  apiKeys: Pick<ApiKeyService, 'save' | 'readValueById'> &
    Partial<Pick<ApiKeyService, 'delete'>>;
  managedKeys?: Pick<ApiKeyService, 'save' | 'readValueById'> &
    Partial<Pick<ApiKeyService, 'delete'>>;
  validateManagedBinding?: GatewayProviderServiceDeps['validateManagedBinding'];
  readManagedUsageDay?: GatewayProviderServiceDeps['readManagedUsageDay'];
  onBindingsChanged?: () => void;
  drafts?: GatewayProviderServiceDeps['drafts'];
  resolveTeamName?: GatewayTeamNameResolver;
}): GatewayProviderRuntime {
  const feature = createGatewayProviderFeature({
    storePath: options.storePath,
    apiKeys: options.apiKeys,
    managedKeys: options.managedKeys,
    validateManagedBinding: options.validateManagedBinding,
    readManagedUsageDay: options.readManagedUsageDay,
    onBindingsChanged: options.onBindingsChanged,
    drafts: options.drafts,
  });
  const withDraftOwner = registerGatewayProviderIpc(
    options.ipcMain,
    feature,
    options.resolveTeamName
  );
  return {
    feature,
    withDraftOwner,
    gatewayUsage: {
      listSources: () => feature.listGatewayUsageSources(),
      readUsageDay: (gatewayUsageRef, day) => feature.readGatewayUsageDay(gatewayUsageRef, day),
    },
  };
}
