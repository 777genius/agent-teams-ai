export { registerPrMonitorHttp } from './adapters/input/http';
export { registerPrMonitorIpc } from './adapters/input/ipc';
export type { ReadOnlyMonitorRuntime } from './adapters/output/localProcesses';
export type { PrMonitorFeature } from './composition/createPrMonitorFeature';
export { createPrMonitorFeature } from './composition/createPrMonitorFeature';
export { isTrustedRenderer } from './infrastructure/trustedRenderer';
