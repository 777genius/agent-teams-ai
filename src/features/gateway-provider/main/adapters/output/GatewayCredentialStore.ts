import crypto from 'node:crypto';

import {
  deriveSecretFingerprint,
  secretFingerprintsEqual,
} from '@agent-teams/legacy-agent-host/management/secret-fingerprint';

import type { SecretFingerprintKdf } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';

export type GatewayCredentialStatus = 'ready' | 'credential_changed' | 'credential_missing';

export interface ResolvedGatewayCredential {
  storageRef: string;
  value: string;
  status: 'ready';
}

export function hashGatewayUsageRef(canonicalEndpoint: string, keyFingerprint: string): string {
  return crypto
    .createHash('sha256')
    .update(`${canonicalEndpoint}\n${keyFingerprint}`, 'utf8')
    .digest('hex');
}

export class GatewayCredentialError extends Error {
  constructor(
    message: string,
    readonly reason: 'credential_changed' | 'credential_missing'
  ) {
    super(message);
    this.name = 'GatewayCredentialError';
  }
}

export class GatewayCredentialStore {
  constructor(private readonly apiKeys: Pick<ApiKeyService, 'save' | 'readValueById'>) {}

  async readExact(
    storageRef: string,
    keyFingerprint: string,
    keyFingerprintKdf?: SecretFingerprintKdf
  ): Promise<ResolvedGatewayCredential> {
    let value: string | null;
    try {
      value = await this.apiKeys.readValueById(storageRef, { requireSecureBackend: true });
    } catch {
      throw new GatewayCredentialError(
        'The gateway key record cannot be decrypted. Re-enter the original key.',
        'credential_changed'
      );
    }
    if (value === null) {
      throw new GatewayCredentialError(
        'The gateway key record was deleted. Re-enter the original key.',
        'credential_missing'
      );
    }
    if (!keyFingerprintKdf) {
      throw new GatewayCredentialError(
        'This gateway binding uses a legacy key fingerprint. Re-enter the original key to migrate it.',
        'credential_changed'
      );
    }
    const derived = await deriveSecretFingerprint(value, keyFingerprintKdf);
    if (!secretFingerprintsEqual(derived.fingerprint, keyFingerprint)) {
      throw new GatewayCredentialError(
        'The gateway key was changed outside this binding. Re-enter the original key.',
        'credential_changed'
      );
    }
    return { storageRef, value, status: 'ready' };
  }

  async status(
    storageRef: string,
    keyFingerprint: string,
    keyFingerprintKdf?: SecretFingerprintKdf
  ): Promise<GatewayCredentialStatus> {
    try {
      await this.readExact(storageRef, keyFingerprint, keyFingerprintKdf);
      return 'ready';
    } catch (error) {
      return error instanceof GatewayCredentialError ? error.reason : 'credential_changed';
    }
  }

  async readLegacyValue(storageRef: string): Promise<string | null> {
    // Compatibility-only comparison after explicit key re-entry; never a launch credential.
    return this.apiKeys.readValueById(storageRef);
  }

  async ensure(input: {
    apiKey: string;
    keyFingerprint: string;
    keyFingerprintKdf: SecretFingerprintKdf;
    teamName: string;
    memberName: string;
    existingStorageRef?: string;
  }): Promise<string> {
    if (input.existingStorageRef) {
      try {
        await this.readExact(
          input.existingStorageRef,
          input.keyFingerprint,
          input.keyFingerprintKdf
        );
        return input.existingStorageRef;
      } catch {
        // Deleted or edited through the shared editor: restore a dedicated record for the
        // same fingerprint so accounting identity (usage ref) does not change.
      }
    }
    const saved = await this.apiKeys.save(
      {
        name: `Gateway ${input.teamName}/${input.memberName}`,
        envVarName: `GATEWAY_KEY_${input.keyFingerprint.slice(0, 16).toUpperCase()}`,
        value: input.apiKey,
        scope: 'user',
      },
      { requireSecureBackend: true }
    );
    return saved.id;
  }
}
