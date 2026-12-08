import { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';
import { GatewayProviderService } from '../application/GatewayProviderService';
import { JsonGatewayProviderStore } from '../infrastructure/JsonGatewayProviderStore';

import type {
  GatewayBindMemberRequest,
  GatewayMemberBindingDto,
  GatewayProbeModelsRequest,
  GatewayProfileDto,
  GatewayProfileSaveRequest,
  GatewayUnbindMemberRequest,
  GetTokManagedBinding,
} from '../../contracts/index';
import type { GatewayModelUsage, GatewayUsageSourceInfo } from '../../core/application/usage';
import type { GatewayProviderServiceDeps } from '../application/GatewayProviderService';
import type {
  ResolvedMemberGatewayConnection,
  ResolveMemberGatewayConnectionOptions,
} from '../application/GatewayProviderService';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';

export interface GatewayProviderFeatureFacade {
  listGatewayProfiles(): Promise<GatewayProfileDto[]>;
  saveGatewayProfile(request: GatewayProfileSaveRequest): Promise<GatewayProfileDto>;
  deleteGatewayProfile(id: string): Promise<void>;
  probeGatewayModels(request: GatewayProbeModelsRequest): Promise<string[]>;
  listGatewayBindings(teamName?: string, draftOwner?: string): Promise<GatewayMemberBindingDto[]>;
  bindGatewayMember(
    request: GatewayBindMemberRequest,
    draftOwner?: string
  ): Promise<GatewayMemberBindingDto>;
  bindManagedGetTokMember(
    request: GatewayBindMemberRequest,
    managed: GetTokManagedBinding,
    draftOwner?: string,
    expectedBinding?: Pick<GatewayMemberBindingDto, 'gatewayUsageRef' | 'boundAt'> | null,
    assertCurrent?: () => void,
    expectedEndpoint?: string
  ): Promise<GatewayMemberBindingDto>;
  recoverGatewayDraftBindings(owner?: string): Promise<void>;
  unbindGatewayMember(request: GatewayUnbindMemberRequest, draftOwner?: string): Promise<void>;
  reconcileGatewayDraftBindings(
    teamName: string,
    memberNames: readonly string[],
    owner?: string
  ): Promise<void>;
  retireTeamGatewayBindings(teamName: string): Promise<void>;
  resolveMemberConnection(
    teamName: string,
    memberName: string,
    model?: string,
    options?: ResolveMemberGatewayConnectionOptions
  ): Promise<ResolvedMemberGatewayConnection | null>;
  markRuntimeArtifactActive(gatewayUsageRef: string): Promise<void>;
  markRuntimeArtifactRetired(gatewayUsageRef: string): Promise<void>;
  listGatewayUsageSources(): Promise<GatewayUsageSourceInfo[]>;
  readGatewayUsageDay(gatewayUsageRef: string, day: string): Promise<GatewayModelUsage[]>;
}

export function createGatewayProviderFeature(deps: {
  storePath: string;
  apiKeys: Pick<ApiKeyService, 'save' | 'readValueById'>;
  managedKeys?: Pick<ApiKeyService, 'save' | 'readValueById'>;
  validateManagedBinding?: GatewayProviderServiceDeps['validateManagedBinding'];
  readManagedUsageDay?: GatewayProviderServiceDeps['readManagedUsageDay'];
  onBindingsChanged?: () => void;
  drafts?: GatewayProviderServiceDeps['drafts'];
}): GatewayProviderFeatureFacade {
  const service = new GatewayProviderService({
    store: new JsonGatewayProviderStore(deps.storePath),
    credentials: new GatewayCredentialStore(deps.apiKeys, deps.managedKeys),
    clock: { now: () => new Date() },
    onBindingsChanged: deps.onBindingsChanged,
    drafts: deps.drafts,
    validateManagedBinding: deps.validateManagedBinding,
    readManagedUsageDay: deps.readManagedUsageDay,
  });

  return {
    listGatewayProfiles: () => service.listProfiles(),
    saveGatewayProfile: (request) => service.saveProfile(request),
    deleteGatewayProfile: (id) => service.deleteProfile(id),
    probeGatewayModels: (request) => service.probeModels(request),
    listGatewayBindings: (teamName, owner) => service.listBindings(teamName, owner),
    bindGatewayMember: (request, owner) => service.bindMember(request, owner),
    bindManagedGetTokMember: (request, managed, owner, expectedBinding, assertCurrent, endpoint) =>
      service.bindMember(request, owner, managed, expectedBinding, assertCurrent, endpoint),
    unbindGatewayMember: (request, owner) => service.unbindMember(request, owner),
    reconcileGatewayDraftBindings: (team, members, owner) =>
      service.reconcileGatewayDraftBindings(team, members, owner),
    recoverGatewayDraftBindings: (owner) => service.recoverDraftBindings(owner),
    retireTeamGatewayBindings: (teamName) => service.unbindTeam(teamName),
    resolveMemberConnection: (...args) => service.resolveMemberConnection(...args),
    markRuntimeArtifactActive: (ref) => service.markRuntimeArtifactActive(ref),
    markRuntimeArtifactRetired: (ref) => service.markRuntimeArtifactRetired(ref),
    listGatewayUsageSources: () => service.listUsageSources(),
    readGatewayUsageDay: (ref, day) => service.readUsageDay(ref, day),
  };
}
