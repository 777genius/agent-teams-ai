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
import type { GatewayHostCreationReceipt, GatewayPurgeRetirementIntent } from '../../core/domain';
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
    draftOwner?: string,
    assertCurrent?: () => void,
    ownershipSelection?: string
  ): Promise<GatewayMemberBindingDto>;
  bindManagedGetTokMember(
    request: GatewayBindMemberRequest,
    managed: GetTokManagedBinding,
    draftOwner?: string,
    expectedBinding?: Pick<GatewayMemberBindingDto, 'gatewayUsageRef' | 'boundAt'> | null,
    assertCurrent?: () => void,
    expectedEndpoint?: string,
    ownershipSelection?: string
  ): Promise<GatewayMemberBindingDto>;
  recoverGatewayDraftBindings(owner?: string): Promise<void>;
  unbindGatewayMember(
    request: GatewayUnbindMemberRequest,
    assertCurrent?: () => void,
    ownershipSelection?: string,
    draftOwner?: string
  ): Promise<void>;
  reconcileGatewayDraftBindings(
    teamName: string,
    memberNames: readonly string[],
    owner?: string,
    assertCurrent?: () => void,
    ownershipSelection?: string
  ): Promise<void>;
  retireTeamGatewayBindings(teamName: string, assertCurrent?: () => void): Promise<void>;
  retireMemberGatewayBindings(
    teamName: string,
    receipts: Parameters<GatewayProviderService['retireMemberBindings']>[1],
    assertCurrent: () => void
  ): Promise<void>;
  retainHostTeamCreation(
    receipts: readonly GatewayHostCreationReceipt[]
  ): Promise<GatewayHostCreationReceipt[]>;
  forgetHostTeamCreation(receipts: readonly GatewayHostCreationReceipt[]): Promise<void>;
  prepareTeamPurgeRetirement(input: Omit<GatewayPurgeRetirementIntent, 'receipts'>): Promise<void>;
  completeTeamPurgeRetirement(
    identity: Omit<GatewayPurgeRetirementIntent, 'receipts'>
  ): Promise<void>;
  cancelTeamPurgeRetirement(
    identity: Omit<GatewayPurgeRetirementIntent, 'receipts'>
  ): Promise<void>;
  listPendingTeamPurgeRetirements(): Promise<GatewayPurgeRetirementIntent[]>;
  resolveMemberConnection(
    teamName: string,
    memberName: string,
    model?: string,
    options?: ResolveMemberGatewayConnectionOptions
  ): Promise<ResolvedMemberGatewayConnection | null>;
  markRuntimeArtifactActive(gatewayUsageRef: string): Promise<void>;
  markRuntimeArtifactRetired(gatewayUsageRef: string): Promise<void>;
  listGatewayUsageSources(): Promise<GatewayUsageSourceInfo[]>;
  readGatewayRetirementSnapshot(): ReturnType<GatewayProviderService['readRetirementSnapshot']>;
  readGatewayUsageDay(gatewayUsageRef: string, day: string): Promise<GatewayModelUsage[]>;
}

export function createGatewayProviderFeature(deps: {
  storePath: string;
  apiKeys: Pick<ApiKeyService, 'save' | 'readValueById'> & Partial<Pick<ApiKeyService, 'delete'>>;
  managedKeys?: Pick<ApiKeyService, 'save' | 'readValueById'> &
    Partial<Pick<ApiKeyService, 'delete'>>;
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
    bindGatewayMember: (request, owner, assertCurrent, ownershipSelection) =>
      service.bindMember(
        request,
        owner,
        undefined,
        undefined,
        assertCurrent,
        undefined,
        ownershipSelection
      ),
    bindManagedGetTokMember: (
      request,
      managed,
      owner,
      expectedBinding,
      assertCurrent,
      endpoint,
      ownershipSelection
    ) =>
      service.bindMember(
        request,
        owner,
        managed,
        expectedBinding,
        assertCurrent,
        endpoint,
        ownershipSelection
      ),
    unbindGatewayMember: (request, assertCurrent, ownershipSelection, owner) =>
      service.unbindMember(request, assertCurrent, ownershipSelection, owner),
    reconcileGatewayDraftBindings: (...args) => service.reconcileGatewayDraftBindings(...args),
    recoverGatewayDraftBindings: (owner) => service.recoverDraftBindings(owner),
    retireTeamGatewayBindings: (teamName, assertCurrent) =>
      service.unbindTeam(teamName, assertCurrent),
    retireMemberGatewayBindings: (teamName, receipts, assertCurrent) =>
      service.retireMemberBindings(teamName, receipts, assertCurrent),
    retainHostTeamCreation: (receipts) => service.retainHostTeamCreation(receipts),
    forgetHostTeamCreation: (receipts) => service.forgetHostTeamCreation(receipts),
    prepareTeamPurgeRetirement: (input) => service.prepareTeamPurgeRetirement(input),
    completeTeamPurgeRetirement: (identity) => service.completeTeamPurgeRetirement(identity),
    cancelTeamPurgeRetirement: (identity) => service.cancelTeamPurgeRetirement(identity),
    listPendingTeamPurgeRetirements: () => service.listPendingTeamPurgeRetirements(),
    resolveMemberConnection: (...args) => service.resolveMemberConnection(...args),
    markRuntimeArtifactActive: (ref) => service.markRuntimeArtifactActive(ref),
    markRuntimeArtifactRetired: (ref) => service.markRuntimeArtifactRetired(ref),
    listGatewayUsageSources: () => service.listUsageSources(),
    readGatewayRetirementSnapshot: () => service.readRetirementSnapshot(),
    readGatewayUsageDay: (ref, day) => service.readUsageDay(ref, day),
  };
}
