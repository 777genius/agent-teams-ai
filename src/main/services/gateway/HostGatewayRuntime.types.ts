import type { GatewayRunMetadataStore } from './GatewayRunMetadataStore';

export type HostGatewayMetadata = Pick<
  GatewayRunMetadataStore,
  | 'snapshotHostLaunch'
  | 'markHostDispatched'
  | 'readHostOperation'
  | 'readHostBindingOwners'
  | 'readPendingHostLaunches'
  | 'withHostPreparation'
  | 'recoverHostOperation'
  | 'recordHostRuns'
  | 'recordHostCapture'
  | 'confirmHostRunsStopped'
  | 'confirmLaunchStopped'
  | 'abortUnspawnedLaunch'
>;
