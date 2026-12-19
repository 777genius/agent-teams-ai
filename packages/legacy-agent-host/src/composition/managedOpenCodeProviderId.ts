/** Reserved identity shape emitted by GatewayArtifactId for one managed usage source. */
const MANAGED_OPEN_CODE_PROVIDER_ID = /^gateway-[a-z0-9_-]{1,21}-[a-z0-9_-]{1,21}-[a-f0-9]{12}$/;

/** Avoid treating arbitrary user-defined OpenCode providers as managed Gateway routes. */
export function isManagedOpenCodeGatewayProviderId(value: unknown): value is string {
  return typeof value === 'string' && MANAGED_OPEN_CODE_PROVIDER_ID.test(value);
}
