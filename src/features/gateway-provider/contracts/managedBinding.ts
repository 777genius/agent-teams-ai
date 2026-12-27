import type { GetTokManagedBinding } from './index';

/** Reject broken managed ownership instead of silently treating it as an ordinary credential. */
export function readGetTokManagedBinding(value: unknown): GetTokManagedBinding | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid Agent Teams AI subscription ownership receipt.');
  const v = value as Record<string, unknown>;
  if (v.kind !== 'gettok' || v.runtimeId !== 'opencode')
    throw new Error('Unsupported Agent Teams AI subscription ownership receipt.');
  if (typeof v.revision !== 'number' || !Number.isSafeInteger(v.revision) || v.revision < 1)
    throw new Error('Invalid Agent Teams AI subscription revision.');
  for (const key of ['accountId', 'grantId', 'bindingId', 'keyId', 'modelId'])
    if (typeof v[key] !== 'string' || !v[key] || v[key].length > 512)
      throw new Error('Invalid Agent Teams AI subscription ownership receipt.');
  const hasGroupId = v.groupId !== undefined;
  const hasSubscriptionId = v.subscriptionId !== undefined;
  if (hasGroupId !== hasSubscriptionId)
    throw new Error('Incomplete Agent Teams AI subscription profile identity.');
  for (const key of ['groupId', 'subscriptionId'])
    if (v[key] !== undefined && (typeof v[key] !== 'string' || !/^[1-9][0-9]{0,63}$/.test(v[key])))
      throw new Error('Invalid Agent Teams AI subscription profile identity.');
  return {
    kind: 'gettok',
    accountId: v.accountId as string,
    grantId: v.grantId as string,
    bindingId: v.bindingId as string,
    keyId: v.keyId as string,
    revision: v.revision,
    runtimeId: 'opencode',
    modelId: v.modelId as string,
    ...(typeof v.groupId === 'string' ? { groupId: v.groupId } : {}),
    ...(typeof v.subscriptionId === 'string' ? { subscriptionId: v.subscriptionId } : {}),
  };
}
