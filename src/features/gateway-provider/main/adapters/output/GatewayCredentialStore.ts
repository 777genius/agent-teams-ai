import crypto from 'node:crypto';

import {
  deriveSecretFingerprint,
  secretFingerprintsEqual,
} from '@agent-teams/legacy-agent-host/management/secret-fingerprint';

import type { GatewayUsageSource } from '../../../core/domain';
import type { SecretFingerprintKdf } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';

type CredentialVault = Pick<ApiKeyService, 'save' | 'readValueById'> &
  Partial<Pick<ApiKeyService, 'delete'>>;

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

function matchesLegacyFingerprint(value: string, fingerprint: string): boolean {
  // Compatibility-only verification of the pre-KDF fingerprint. Never persist a new
  // credential digest with this fast legacy algorithm.
  if (!/^[a-f0-9]{64}$/i.test(fingerprint)) return false;
  const actual = crypto.createHash('sha256').update(value, 'utf8').digest();
  const expected = Buffer.from(fingerprint, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export async function matchesSourceCredential(
  apiKey: string,
  source: GatewayUsageSource
): Promise<boolean> {
  if (!source.keyFingerprintKdf) return matchesLegacyFingerprint(apiKey, source.keyFingerprint);
  const derived = await deriveSecretFingerprint(apiKey, source.keyFingerprintKdf);
  return secretFingerprintsEqual(derived.fingerprint, source.keyFingerprint);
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
  constructor(
    private readonly apiKeys: CredentialVault,
    private readonly managedKeys?: CredentialVault
  ) {}

  async readExact(
    storageRef: string,
    keyFingerprint: string,
    keyFingerprintKdf?: SecretFingerprintKdf
  ): Promise<ResolvedGatewayCredential> {
    let value: string | null;
    try {
      if (storageRef.startsWith('gettok:')) {
        if (!this.managedKeys) throw new Error('Managed credential storage is unavailable.');
        value = await this.managedKeys.readValueById(storageRef.slice(7), {
          requireSecureBackend: true,
        });
      } else {
        value = await this.apiKeys.readValueById(storageRef, { requireSecureBackend: true });
      }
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
    if (keyFingerprintKdf === undefined && !storageRef.startsWith('gettok:')) {
      throw new GatewayCredentialError(
        'This gateway binding uses a legacy key fingerprint. Re-enter the original key to migrate it.',
        'credential_changed'
      );
    }
    // Existing GetTok bindings already require their dedicated secure vault. Keep
    // their original fingerprint read-only until an explicit managed rebind.
    const matches =
      keyFingerprintKdf === undefined
        ? matchesLegacyFingerprint(value, keyFingerprint)
        : secretFingerprintsEqual(
            (await deriveSecretFingerprint(value, keyFingerprintKdf)).fingerprint,
            keyFingerprint
          );
    if (!matches) {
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
      if (error instanceof GatewayCredentialError) return error.reason;
      throw error;
    }
  }

  async remove(storageRef: string): Promise<void> {
    const managed = storageRef.startsWith('gettok:');
    const vault = managed ? this.managedKeys : this.apiKeys;
    const id = managed ? storageRef.slice(7) : storageRef;
    await vault?.delete?.(id);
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
    managed?: boolean;
    assertCurrent?: () => void;
  }): Promise<string> {
    input.assertCurrent?.();
    if (input.existingStorageRef) {
      let verified = false;
      try {
        await this.readExact(
          input.existingStorageRef,
          input.keyFingerprint,
          input.keyFingerprintKdf
        );
        verified = true;
      } catch (error) {
        if (!(error instanceof GatewayCredentialError)) throw error;
        // Deleted or edited through the shared editor: restore a dedicated record for the
        // same fingerprint so accounting identity (usage ref) does not change.
      }
      input.assertCurrent?.();
      if (verified) return input.existingStorageRef;
    }
    input.assertCurrent?.();
    const vault = input.managed ? this.managedKeys : this.apiKeys;
    if (!vault) throw new Error('Secure Agent Teams AI subscription storage is unavailable.');
    const saved = await vault.save(
      {
        name: `Gateway ${input.teamName}/${input.memberName}`,
        envVarName: `GATEWAY_KEY_${input.keyFingerprint.slice(0, 16).toUpperCase()}`,
        value: input.apiKey,
        scope: 'user',
      },
      { requireSecureBackend: true }
    );
    return input.managed ? `gettok:${saved.id}` : saved.id;
  }
}
