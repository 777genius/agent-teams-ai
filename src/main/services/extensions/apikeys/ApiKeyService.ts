/**
 * ApiKeyService — encrypted API key storage with CRUD operations.
 *
 * Encryption strategy (in priority order):
 * 1. Electron safeStorage (OS keychain: macOS Keychain / Windows DPAPI / Linux gnome-libsecret/kwallet)
 * 2. AES-256-GCM with machine-derived key (Linux fallback when no keyring is available).
 *    The key comes from hostname/username/CPU, so this is weak obfuscation, not a secret.
 *
 * File permissions: 0o600 (owner read/write only) on Unix systems.
 * Storage file: ~/.claude/api-keys.json (sandbox mock keychain runs: <userData>/api-keys/api-keys.json)
 */

import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  assertClaudeConnectionFile,
  captureClaudeConnectionFile,
} from '@agent-teams/legacy-agent-host/runtime-sources';
import { withFileLock } from '@main/services/team/fileLock';
import { AGENT_TEAMS_ELECTRON_MOCK_KEYCHAIN_ENV } from '@main/utils/electronDevPathOverrides';
import { atomicWriteAsync, syncDirectoryDurably } from '@main/utils/atomicWrite';
import { syncFile } from '@main/utils/durableFileSync';
import { createLogger } from '@shared/utils/logger';
import { app, safeStorage } from 'electron';

import type { AtomicWriteOptions } from '@main/utils/atomicWrite';
import type {
  ApiKeyEntry,
  ApiKeyLookupResult,
  ApiKeySaveRequest,
  ApiKeyStorageStatus,
} from '@shared/types/extensions';

const logger = createLogger('Extensions:ApiKeys');
const ENV_KEY_RE = /^[A-Z_][A-Z0-9_]{0,100}$/i;

/** How the value was encrypted on disk */
type EncryptionMethod = 'safeStorage' | 'aes-local' | 'base64';

interface ApiKeyStoragePolicy {
  requireSecureBackend?: boolean;
  sharedDurableStore?: boolean;
}

interface StoredApiKey {
  id: string;
  name: string;
  envVarName: string;
  encryptedValue: string;
  /** @deprecated Use encryptionMethod instead. Kept for migration. */
  encrypted?: boolean;
  encryptionMethod?: EncryptionMethod;
  scope: 'user' | 'project';
  projectPath?: string;
  createdAt: string;
  updatedAt?: string;
}

/** AES-256-GCM constants */
const AES_IV_BYTES = 12;
const AES_TAG_BYTES = 16;
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEY_BYTES = 32;
const PBKDF2_SALT = 'claude-apikey-storage-v1';

/**
 * True only for the sandbox mock keychain enabled by electronDevPathOverrides: the same
 * opt-in env and unpackaged app, so a manual CLI switch never changes the backend.
 */
function isMockKeychain(): boolean {
  try {
    return (
      process.env[AGENT_TEAMS_ELECTRON_MOCK_KEYCHAIN_ENV] === '1' &&
      app.isPackaged === false &&
      app.commandLine.hasSwitch('use-mock-keychain')
    );
  } catch {
    return false;
  }
}

export class ApiKeyService {
  private cache: StoredApiKey[] | null = null;
  private mutations = Promise.resolve();
  private aesKey: Buffer | null = null;
  private readonly reportedDecryptFailures = new Set<string>();

  constructor(
    private readonly claudeDir?: string,
    private readonly policy: ApiKeyStoragePolicy = {}
  ) {}

  // Resolved lazily: constructing the service must not touch Electron `app`.
  private get filePath(): string {
    // The sandbox mock keychain must never put keys into the real ~/.claude.
    const baseDir =
      this.claudeDir ??
      (isMockKeychain()
        ? path.join(app.getPath('userData'), 'api-keys')
        : path.join(os.homedir(), '.claude'));
    return path.join(baseDir, 'api-keys.json');
  }

  // ── Public API ──────────────────────────────────────────────────────────

  async list(): Promise<ApiKeyEntry[]> {
    const keys = await this.readStore();
    return keys.map((k) => ({
      id: k.id,
      name: k.name,
      envVarName: k.envVarName,
      maskedValue: this.mask(this.decrypt(k)),
      scope: k.scope,
      projectPath: k.projectPath,
      createdAt: k.createdAt,
    }));
  }

  /** Main-only marker lookup; duplicate records remain visible without decrypting values. */
  async findIdsByEnvVarName(envVarName: string): Promise<string[]> {
    const keys = await this.readStore();
    return keys.filter((key) => key.envVarName === envVarName).map((key) => key.id);
  }

  /** Main-only policy can strengthen this operation without changing the shared vault. */
  async save(request: ApiKeySaveRequest, policy: ApiKeyStoragePolicy = {}): Promise<ApiKeyEntry> {
    return this.serialize(async () =>
      this.saveSnapshot(request, [...(await this.readMutationStore(policy))], policy)
    );
  }

  /** Main-only replacement of a feature's singleton credential, in one atomic snapshot. */
  async replaceByEnvVarName(
    request: Omit<ApiKeySaveRequest, 'id'>,
    signal?: AbortSignal
  ): Promise<ApiKeyEntry> {
    return this.serialize(async () => {
      signal?.throwIfAborted();
      const previous = await this.readMutationStore();
      signal?.throwIfAborted();
      const first = previous.find((key) => key.envVarName === request.envVarName);
      const keys = previous.filter(
        (key) => key.envVarName !== request.envVarName || key.id === first?.id
      );
      return this.saveSnapshot({ ...request, id: first?.id }, keys, {
        signal,
        durability: 'strict',
      });
    });
  }

  private async saveSnapshot(
    request: ApiKeySaveRequest,
    keys: StoredApiKey[],
    options: Pick<AtomicWriteOptions, 'signal' | 'durability'> & ApiKeyStoragePolicy = {}
  ): Promise<ApiKeyEntry> {
    if (!request.name?.trim()) throw new Error('Key name is required');
    if (!request.envVarName?.trim()) throw new Error('Environment variable name is required');
    if (!ENV_KEY_RE.test(request.envVarName)) {
      throw new Error(
        `Invalid env var name: "${request.envVarName}". Use uppercase letters, digits, underscores.`
      );
    }
    if (!request.value) throw new Error('Key value is required');
    if (request.scope === 'project' && !request.projectPath?.trim()) {
      throw new Error('Project-scoped API keys require a project path');
    }

    const now = new Date().toISOString();
    const { method, value } = this.encrypt(request.value, options.requireSecureBackend);

    if (request.id) {
      const idx = keys.findIndex((k) => k.id === request.id);
      if (idx === -1) throw new Error(`API key not found: ${request.id}`);
      keys[idx] = {
        ...keys[idx],
        name: request.name.trim(),
        envVarName: request.envVarName.trim(),
        encryptedValue: value,
        encryptionMethod: method,
        scope: request.scope,
        projectPath: request.scope === 'project' ? request.projectPath?.trim() : undefined,
        updatedAt: now,
      };
      delete keys[idx].encrypted;
    } else {
      keys.push({
        id: crypto.randomUUID(),
        name: request.name.trim(),
        envVarName: request.envVarName.trim(),
        encryptedValue: value,
        encryptionMethod: method,
        scope: request.scope,
        projectPath: request.scope === 'project' ? request.projectPath?.trim() : undefined,
        createdAt: now,
      });
    }

    await this.writeStore(keys, { signal: options.signal, durability: options.durability });
    const saved = keys[request.id ? keys.findIndex((k) => k.id === request.id) : keys.length - 1];
    return {
      id: saved.id,
      name: saved.name,
      envVarName: saved.envVarName,
      maskedValue: this.mask(request.value),
      scope: saved.scope,
      projectPath: saved.projectPath,
      createdAt: saved.createdAt,
    };
  }

  async delete(id: string): Promise<void> {
    return this.serialize(async () => {
      const keys = await this.readMutationStore();
      const filtered = keys.filter((k) => k.id !== id);
      if (filtered.length === keys.length) throw new Error(`API key not found: ${id}`);
      await this.writeStore(filtered);
    });
  }

  /** Remove feature-owned markers in one snapshot, including duplicates and already-absent keys. */
  async deleteByEnvVarNames(envVarNames: readonly string[]): Promise<void> {
    if (!envVarNames.length) return;
    const markers = new Set(envVarNames);
    return this.serialize(async () => {
      const keys = await this.readMutationStore();
      const filtered = keys.filter((key) => !markers.has(key.envVarName));
      if (filtered.length !== keys.length) await this.writeStore(filtered);
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.mutations.then(() => this.withSharedStoreLock(operation));
    this.mutations = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  async lookup(envVarNames: string[], projectPath?: string): Promise<ApiKeyLookupResult[]> {
    if (!envVarNames.length) return [];
    const keys = await this.readStore();
    return Array.from(new Set(envVarNames)).flatMap((envVarName) => {
      const preferred = this.pickPreferredKey(
        keys.filter((key) => key.envVarName === envVarName),
        projectPath
      );
      if (!preferred) {
        return [];
      }

      return [
        {
          envVarName: preferred.envVarName,
          value: this.decrypt(preferred),
        },
      ];
    });
  }

  async lookupPreferred(
    envVarName: string,
    projectPath?: string
  ): Promise<ApiKeyLookupResult | null> {
    const keys = await this.readStore();
    const preferred = this.pickPreferredKey(
      keys.filter((key) => key.envVarName === envVarName),
      projectPath
    );

    if (!preferred) {
      return null;
    }

    return {
      envVarName: preferred.envVarName,
      value: this.decrypt(preferred),
    };
  }

  /** Main-only exact snapshot. This service alone selects, decrypts and owns persisted credentials. */
  async capturePreferredOriginal(
    envVarName: string,
    projectPath?: string,
    originalId?: string | null
  ) {
    const original = captureClaudeConnectionFile(this.filePath);
    return this.withSharedStoreLock(async () => {
      const keys = await this.loadStore(false, true);
      assertClaudeConnectionFile(original);
      const selected =
        originalId === undefined
          ? this.pickPreferredKey(
              keys.filter((key) => key.envVarName === envVarName),
              projectPath
            )
          : originalId === null
            ? null
            : keys.find((key) => key.id === originalId);
      if (
        originalId &&
        (!selected ||
          selected.envVarName !== envVarName ||
          (selected.scope === 'project' && selected.projectPath !== projectPath))
      )
        throw new Error('Captured credential unavailable');
      const value = selected
        ? this.decryptStored(selected, this.policy.requireSecureBackend)
        : null;
      assertClaudeConnectionFile(original);
      return Object.freeze({ id: selected?.id ?? null, value, file: Object.freeze(original) });
    });
  }

  async hasPreferred(envVarName: string, projectPath?: string): Promise<boolean> {
    const keys = await this.readStore();
    const preferred = this.pickPreferredKey(
      keys.filter((key) => key.envVarName === envVarName),
      projectPath
    );

    return Boolean(preferred?.encryptedValue);
  }

  /**
   * Main-only exact read for feature-owned credentials.
   * Returns null when the record is gone; throws when it cannot be decrypted.
   */
  async readValueById(id: string, policy: ApiKeyStoragePolicy = {}): Promise<string | null> {
    const keys = await this.readStore(policy);
    const stored = keys.find((key) => key.id === id);
    if (!stored) return null;
    return this.decryptStored(stored, policy.requireSecureBackend);
  }

  async getStorageStatus(): Promise<ApiKeyStorageStatus> {
    const secure = this.isSecureBackend();
    const backend = this.getBackendName();
    let fileSecure = true;
    if (process.platform !== 'win32') {
      try {
        const stat = await fs.stat(this.filePath);
        fileSecure = (stat.mode & 0o077) === 0;
      } catch {
        // File doesn't exist yet — considered secure
      }
    }
    return {
      encryptionMethod: secure ? 'os-keychain' : 'aes-local',
      backend,
      fileSecure,
    };
  }

  // ── Encryption ──────────────────────────────────────────────────────────

  /**
   * Check if the OS provides a real secure backend (not basic_text).
   * On Linux, safeStorage.isEncryptionAvailable() returns true even with basic_text
   * backend (hardcoded password), so we must check the actual backend name.
   */
  private isSecureBackend(): boolean {
    if (isMockKeychain()) return false;
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (process.platform === 'linux') {
        const backend = safeStorage.getSelectedStorageBackend();
        return backend !== 'basic_text' && backend !== 'unknown';
      }
      return true; // macOS Keychain / Windows DPAPI are always reliable
    } catch {
      return false;
    }
  }

  private getBackendName(): string {
    if (isMockKeychain()) return 'mock keychain (sandbox, AES fallback)';
    if (process.platform === 'darwin') return 'macOS Keychain';
    if (process.platform === 'win32') return 'Windows DPAPI';
    try {
      return safeStorage.getSelectedStorageBackend();
    } catch {
      return 'unknown';
    }
  }

  private encrypt(
    value: string,
    requireSecureBackend = false
  ): { method: EncryptionMethod; value: string } {
    // Try OS keychain first
    if (this.isSecureBackend()) {
      try {
        const buf = safeStorage.encryptString(value);
        return { method: 'safeStorage', value: buf.toString('base64') };
      } catch (err) {
        if (this.policy.requireSecureBackend || requireSecureBackend)
          throw new Error(
            'Secure system credential storage failed. Unlock your keychain and try again.'
          );
        logger.warn('safeStorage encryption failed, falling back to AES-local:', err);
      }
    }

    if (this.policy.requireSecureBackend || requireSecureBackend)
      throw new Error(
        'Secure system credential storage is unavailable. Unlock your keychain and try again.'
      );
    // Fallback: AES-256-GCM with machine-derived key
    return { method: 'aes-local', value: this.encryptAesLocal(value) };
  }

  private decrypt(stored: StoredApiKey): string {
    try {
      return this.decryptStored(stored);
    } catch (err) {
      this.reportDecryptFailure(stored, err);
      return '';
    }
  }

  private decryptStored(stored: StoredApiKey, requireSecureBackend = false): string {
    const method = this.resolveMethod(stored);
    if (
      (this.policy.requireSecureBackend || requireSecureBackend) &&
      (method !== 'safeStorage' || !this.isSecureBackend())
    )
      throw new Error(
        'Secure system credential storage is unavailable. Unlock your keychain and sign in again.'
      );

    switch (method) {
      case 'safeStorage': {
        const buf = Buffer.from(stored.encryptedValue, 'base64');
        return safeStorage.decryptString(buf);
      }
      case 'aes-local':
        return this.decryptAesLocal(stored.encryptedValue);
      case 'base64':
        return Buffer.from(stored.encryptedValue, 'base64').toString('utf-8');
    }
  }

  /** Resolve encryption method, handling legacy entries without encryptionMethod field */
  private resolveMethod(stored: StoredApiKey): EncryptionMethod {
    if (stored.encryptionMethod) return stored.encryptionMethod;
    return stored.encrypted ? 'safeStorage' : 'base64';
  }

  private pickPreferredKey(matching: StoredApiKey[], projectPath?: string): StoredApiKey | null {
    const normalizedProjectPath = projectPath?.trim();
    if (normalizedProjectPath) {
      const projectMatch = matching.find(
        (key) => key.scope === 'project' && key.projectPath === normalizedProjectPath
      );
      if (projectMatch) {
        return projectMatch;
      }
    }

    return matching.find((key) => key.scope === 'user') ?? null;
  }

  private reportDecryptFailure(stored: StoredApiKey, err: unknown): void {
    const method = this.resolveMethod(stored);
    const failureKey = [stored.id, stored.updatedAt ?? stored.createdAt, method].join(':');

    if (this.reportedDecryptFailures.has(failureKey)) {
      return;
    }

    this.reportedDecryptFailures.add(failureKey);
    logger.debug(
      [
        'Stored API key could not be decrypted; ignoring it until it is saved again.',
        `envVarName=${stored.envVarName}`,
        `method=${method}`,
        `reason=${this.getErrorMessage(err)}`,
      ].join(' ')
    );
  }

  private getErrorMessage(err: unknown): string {
    const message = err instanceof Error ? err.message : String(err);
    return message.replace(/\s+/g, ' ').trim() || 'unknown';
  }

  // ── AES-256-GCM local encryption ───────────────────────────────────────

  /**
   * Derive an AES key from machine-specific info.
   * Not as secure as OS keychain (extractable with root), but far better than plaintext.
   * Protects against casual read by other users.
   */
  private getAesKey(): Buffer {
    if (this.aesKey) return this.aesKey;

    const material = [os.hostname(), os.userInfo().username, this.getMachineId()].join(':');

    this.aesKey = crypto.pbkdf2Sync(
      material,
      PBKDF2_SALT,
      PBKDF2_ITERATIONS,
      PBKDF2_KEY_BYTES,
      'sha512'
    );
    return this.aesKey;
  }

  private getMachineId(): string {
    if (process.platform !== 'linux') {
      return `${process.platform}-${os.arch()}-${os.cpus()[0]?.model ?? 'unknown'}`;
    }
    // Linux: try /etc/machine-id (systemd) or /var/lib/dbus/machine-id
    const candidates = ['/etc/machine-id', '/var/lib/dbus/machine-id'];
    for (const p of candidates) {
      try {
        const id = readFileSync(p, 'utf-8').trim();
        if (id) return id;
      } catch {
        // Try next candidate
      }
    }
    return `linux-${os.arch()}-${os.cpus()[0]?.model ?? 'unknown'}`;
  }

  private encryptAesLocal(value: string): string {
    const key = this.getAesKey();
    const iv = crypto.randomBytes(AES_IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf-8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    // Format: iv:tag:ciphertext (all base64)
    return [iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
  }

  private decryptAesLocal(stored: string): string {
    const parts = stored.split(':');
    if (parts.length !== 3) throw new Error('Invalid AES-local format');
    const [ivB64, tagB64, dataB64] = parts;
    const key = this.getAesKey();
    const iv = Buffer.from(ivB64, 'base64');
    const tag = Buffer.from(tagB64, 'base64');
    const data = Buffer.from(dataB64, 'base64');

    if (iv.length !== AES_IV_BYTES) throw new Error('Invalid IV length');
    if (tag.length !== AES_TAG_BYTES) throw new Error('Invalid auth tag length');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return decipher.update(data).toString('utf-8') + decipher.final('utf-8');
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private mask(value: string): string {
    if (value.length <= 3) return '***';
    return '*'.repeat(Math.min(value.length - 3, 20)) + value.slice(-3);
  }

  // ── Storage I/O ─────────────────────────────────────────────────────────

  private async withSharedStoreLock<T>(operation: () => Promise<T>): Promise<T> {
    const directory = path.dirname(this.filePath);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    // The shared GetTok vault may itself be a newly-created child directory
    // under userData. Sync its parent before any credential receipt is committed.
    if (this.policy.sharedDurableStore) await syncDirectoryDurably(path.dirname(directory));
    return withFileLock(this.filePath, operation, { preventLiveOwnerTakeover: true });
  }

  /** Shared mutations already own the file lock; never re-enter it. */
  private readMutationStore(policy: ApiKeyStoragePolicy = {}): Promise<StoredApiKey[]> {
    return this.loadStore(false, this.policy.requireSecureBackend || policy.requireSecureBackend);
  }

  private readStore(policy: ApiKeyStoragePolicy = {}): Promise<StoredApiKey[]> {
    return this.withSharedStoreLock(() =>
      this.loadStore(
        !(
          this.policy.requireSecureBackend ||
          this.policy.sharedDurableStore ||
          policy.requireSecureBackend
        ),
        this.policy.requireSecureBackend || policy.requireSecureBackend
      )
    );
  }

  private async loadStore(
    allowReadFallback = false,
    preserveLegacyRecords = false
  ): Promise<StoredApiKey[]> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      const data: unknown = JSON.parse(raw);
      if (!Array.isArray(data)) throw new Error('Stored credentials are invalid.');
      const keys: StoredApiKey[] = data;

      // Fix file permissions if insecure
      await this.ensureFilePermissions();

      // The dedicated shared vault has no legacy migration contract. Never
      // republish a credential snapshot as a side effect of reading it.
      if (this.policy.sharedDurableStore) {
        await syncFile(this.filePath, true);
        await syncDirectoryDurably(path.dirname(this.filePath));
        return keys;
      }

      // A strict feature operation requires explicit key re-entry; reading its
      // snapshot must not silently rewrite a legacy record through the shared fallback.
      const migrated = !preserveLegacyRecords && this.migrateKeys(keys);
      if (migrated) {
        await this.writeStore(keys);
      }

      this.cache = keys;
    } catch (error) {
      const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
      // A read-only fallback must never become a replacement snapshot for a mutation.
      if (!allowReadFallback && !missing) throw error;
      if (this.policy.sharedDurableStore) return [];
      this.cache = [];
    }
    return this.cache;
  }

  /**
   * Migrate legacy entries: re-encrypt base64 entries with current best method.
   * Returns true if any entries were migrated.
   */
  private migrateKeys(keys: StoredApiKey[]): boolean {
    let migrated = false;
    for (let i = 0; i < keys.length; i++) {
      const method = this.resolveMethod(keys[i]);
      if (method === 'base64') {
        try {
          const plaintext = Buffer.from(keys[i].encryptedValue, 'base64').toString('utf-8');
          if (!plaintext) continue;
          const { method: newMethod, value } = this.encrypt(plaintext);
          keys[i] = {
            ...keys[i],
            encryptedValue: value,
            encryptionMethod: newMethod,
          };
          delete keys[i].encrypted;
          migrated = true;
          logger.info(`Migrated API key "${keys[i].name}" from base64 to ${newMethod}`);
        } catch (err) {
          logger.warn(`Failed to migrate API key "${keys[i].name}":`, err);
        }
      }
    }
    return migrated;
  }

  private async writeStore(
    keys: StoredApiKey[],
    options: Pick<AtomicWriteOptions, 'signal' | 'durability'> = {}
  ): Promise<void> {
    await atomicWriteAsync(this.filePath, JSON.stringify(keys, null, 2), {
      mode: 0o600,
      directoryMode: 0o700,
      syncDirectory: true,
      ...options,
      ...(this.policy.sharedDurableStore ? { durability: 'strict' } : {}),
    });

    if (process.platform !== 'win32') {
      try {
        await fs.chmod(this.filePath, 0o600);
      } catch {
        // Best-effort — Windows or restricted FS
      }
    }

    if (!this.policy.sharedDurableStore) this.cache = keys;
  }

  /** Ensure the storage file has owner-only permissions */
  private async ensureFilePermissions(): Promise<void> {
    if (process.platform === 'win32') return;
    try {
      const stat = await fs.stat(this.filePath);
      if ((stat.mode & 0o077) !== 0) {
        logger.warn('API keys file has insecure permissions, fixing to 0600');
        await fs.chmod(this.filePath, 0o600);
      }
    } catch {
      // File may not exist yet
    }
  }
}
