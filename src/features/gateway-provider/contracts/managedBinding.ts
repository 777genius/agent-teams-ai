import type { GetTokManagedBinding } from './index';

/** Reject broken managed ownership instead of silently treating it as an ordinary credential. */
export function readGetTokManagedBinding(value: unknown): GetTokManagedBinding | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid GetTok ownership receipt.');
  const v = value as Record<string, unknown>;
  if (v.kind !== 'gettok' || v.runtimeId !== 'opencode')
    throw new Error('Unsupported GetTok ownership receipt.');
  if (typeof v.revision !== 'number' || !Number.isSafeInteger(v.revision) || v.revision < 1)
    throw new Error('Invalid GetTok revision.');
  for (const key of ['accountId', 'grantId', 'bindingId', 'keyId', 'modelId'])
    if (typeof v[key] !== 'string' || !v[key] || (v[key] as string).length > 512)
      throw new Error('Invalid GetTok ownership receipt.');
  return {
    kind: 'gettok',
    accountId: v.accountId as string,
    grantId: v.grantId as string,
    bindingId: v.bindingId as string,
    keyId: v.keyId as string,
    revision: v.revision,
    runtimeId: 'opencode',
    modelId: v.modelId as string,
  };
}
