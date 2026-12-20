import { randomBytes } from 'node:crypto';

import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';

export interface McpRegistrationStore {
  read(rootFingerprint: string): Promise<string>;
  rotate(rootFingerprint: string): Promise<string>;
}

/** A dedicated strict ApiKeyService owns encryption/locking; generic key IPC never receives it. */
export function createMcpRegistrationStore(
  vault: Pick<ApiKeyService, 'getStorageStatus' | 'list' | 'readValueById' | 'replaceByEnvVarName'>
): McpRegistrationStore {
  const marker = 'AGENT_TEAMS_MCP_REGISTRATION';
  let tail = Promise.resolve();
  const load = (rootFingerprint: string, rotate: boolean): Promise<string> => {
    const result = tail.then(async () => {
      if (
        !/^[a-f0-9]{64}$/.test(rootFingerprint) ||
        (await vault.getStorageStatus()).encryptionMethod !== 'os-keychain'
      )
        throw new Error('Secure storage is unavailable for the app connection.');
      const records = (await vault.list()).filter((entry) => entry.envVarName === marker);
      if (records.length > 1) throw new Error('Stored app connection is ambiguous.');
      const original = records[0];
      if (original) {
        const raw = await vault.readValueById(original.id, { requireSecureBackend: true });
        if (!raw || raw.length > 4096) throw new Error('Stored app connection is unavailable.');
        let saved: unknown;
        try {
          saved = JSON.parse(raw);
        } catch {
          throw new Error('Stored app connection is invalid.');
        }
        if (
          !saved ||
          typeof saved !== 'object' ||
          Array.isArray(saved) ||
          !('version' in saved) ||
          saved.version !== 1 ||
          !('rootFingerprint' in saved) ||
          typeof saved.rootFingerprint !== 'string' ||
          !/^[a-f0-9]{64}$/.test(saved.rootFingerprint) ||
          !('token' in saved) ||
          typeof saved.token !== 'string' ||
          !/^[\w-]{43}$/.test(saved.token) ||
          Object.keys(saved).length !== 3 ||
          original.scope !== 'user' ||
          original.projectPath
        )
          throw new Error('Stored app connection is invalid.');
        if (!rotate && saved.rootFingerprint === rootFingerprint) return saved.token;
      }
      const token = randomBytes(32).toString('base64url');
      await vault.replaceByEnvVarName({
        envVarName: marker,
        name: 'External app connection',
        scope: 'user',
        value: JSON.stringify({ version: 1, rootFingerprint, token }),
      });
      return token;
    });
    tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  };
  return { read: (root) => load(root, false), rotate: (root) => load(root, true) };
}
