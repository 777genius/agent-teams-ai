import { ManagementCommandError } from '../management/commandRecords.js';

// Diagnostic only: the last protected source authority check that refused. The answer stays `held`.
let lastSite: string | undefined;

export function refuseRuntimeSourceAt(site: string): never {
  lastSite = site;
  throw new ManagementCommandError('held');
}

export function takeRuntimeSourceRefusalSite(): string | undefined {
  const site = lastSite;
  lastSite = undefined;
  return site;
}
