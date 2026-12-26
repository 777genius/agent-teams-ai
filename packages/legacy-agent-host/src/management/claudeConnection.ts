import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { deriveProtectedMaterialFingerprint } from './deriveProtectedMaterialFingerprint.js';
import { secretFingerprintKdfSchema } from './secretFingerprint.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';

const path = z.string().min(1).max(8192).refine(value => isAbsolute(value) && !value.includes('\0'));
const integer = z.string().regex(/^-?\d+$/).max(40);
const model = z.string().min(1).max(256).refine(value => !/[\0\r\n]/u.test(value));
export const claudeConnectionFileSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('absent'), path }).strict(),
  z.object({ state: z.literal('present'), path, canonicalPath: path,
    dev: integer, ino: integer, size: integer, mtimeNs: integer, ctimeNs: integer }).strict(),
]);
export type ClaudeConnectionFile = z.infer<typeof claudeConnectionFileSchema>;
export class ClaudeConnectionError extends Error {
  readonly code = 'held';
  constructor() { super('Captured Claude connection unavailable'); }
}
const held = (): never => { throw new ClaudeConnectionError(); };

/** Main captures this under its existing file owner. Host checks metadata only, never vault contents. */
export function captureClaudeConnectionFile(filename: string): ClaudeConnectionFile {
  path.parse(filename);
  try {
    const info = lstatSync(filename, { bigint: true });
    if (!info.isFile() || info.isSymbolicLink() || info.size > 16n * 1024n * 1024n) held();
    return { state: 'present', path: filename, canonicalPath: realpathSync(filename),
      dev: String(info.dev), ino: String(info.ino), size: String(info.size),
      mtimeNs: String(info.mtimeNs), ctimeNs: String(info.ctimeNs) };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')
      return { state: 'absent', path: filename };
    return held();
  }
}

export function assertClaudeConnectionFile(original: ClaudeConnectionFile): void {
  const captured = claudeConnectionFileSchema.parse(original);
  if (!isDeepStrictEqual(captureClaudeConnectionFile(captured.path), captured)) held();
}

const connectionCredentialSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('app-vault'), id: z.string().min(1).max(256) }).strict(),
  z.object({ source: z.literal('environment') }).strict(),
  z.object({ source: z.literal('none') }).strict(),
]);

/** Private Main-to-Host attachment. No field of this object is a durable source candidate. */
const compatibleConnectionMaterialSchema = z.object({
  version: z.literal(1), mode: z.literal('compatible'),
  projectPath: path.nullable(),
  baseUrl: z.string().min(1).max(8192).refine(value => {
    try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) &&
      !url.username && !url.password; } catch { return false; }
  }),
  credential: connectionCredentialSchema,
  authToken: z.string().max(64 * 1024).refine(value => !/[\0\r\n]/u.test(value)),
  apiKey: z.string().min(1).max(64 * 1024).refine(value => !/[\0\r\n]/u.test(value)).optional(),
  model: model.optional(), smallFastModel: model.optional(),
  configFile: claudeConnectionFileSchema, keyFile: claudeConnectionFileSchema,
}).strict();
export const claudeConnectionMaterialSchema = z.discriminatedUnion('mode', [
  compatibleConnectionMaterialSchema,
  z.object({
    version: z.literal(1), mode: z.literal('api_key'), projectPath: path.nullable(),
    credential: connectionCredentialSchema.refine(value => value.source !== 'none'),
    apiKey: z.string().min(1).max(64 * 1024).refine(value => !/[\0\r\n]/u.test(value)),
    configFile: claudeConnectionFileSchema, keyFile: claudeConnectionFileSchema,
  }).strict(),
]);
export type ClaudeConnectionMaterial = z.infer<typeof claudeConnectionMaterialSchema>;
export const claudeConnectionReferenceSchema = z.object({
  version: z.literal(1), fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  fingerprintKdf: secretFingerprintKdfSchema,
  projectPath: path.nullable(), credential: connectionCredentialSchema,
}).strict();
export type ClaudeConnectionReference = z.infer<typeof claudeConnectionReferenceSchema>;
export interface CapturedClaudeConnection {
  readonly material: ClaudeConnectionMaterial;
  assertCurrent(): void;
}

/** An existing operation/profile retains this nominal; it owns no store, registry or credential policy. */
export class PreparedClaudeConnection {
  readonly reference: Readonly<ClaudeConnectionReference>;
  readonly #material: ClaudeConnectionMaterial;
  readonly #current: () => void;
  private constructor(material: ClaudeConnectionMaterial, reference: ClaudeConnectionReference,
    current: () => void) {
    this.#material = material;
    this.#current = current;
    this.reference = Object.freeze({ ...reference,
      credential: Object.freeze({ ...reference.credential }),
      fingerprintKdf: Object.freeze({ ...reference.fingerprintKdf }) });
    Object.freeze(this);
  }

  static async prepare(raw: unknown, identity: CapturedHostFingerprintIdentity,
    assertCurrent: () => void, assertPreparing: () => void = () => {}): Promise<PreparedClaudeConnection> {
    const material = claudeConnectionMaterialSchema.parse(structuredClone(raw));
    let lost = false;
    const current = () => {
      if (lost) held();
      try {
        assertCurrent(); identity.assertCurrent();
        assertClaudeConnectionFile(material.configFile);
        assertClaudeConnectionFile(material.keyFile);
      } catch (error) { lost = true; throw error; }
    };
    const preparing = () => { current(); assertPreparing(); current(); };
    preparing();
    const proof = await deriveProtectedMaterialFingerprint(
      { domain: 'agent-teams/claude-connection/v1', material },
      identity.value.fingerprintKdf, preparing);
    preparing();
    return new PreparedClaudeConnection(material, { version: 1, ...proof,
      projectPath: material.projectPath, credential: material.credential }, current);
  }

  assertCurrent(): void { this.#current(); }

  assertNativeApiKey(): void {
    this.assertCurrent();
    if (this.#material.mode !== 'api_key') held();
  }

  assertScope(projectPath: string): void {
    this.assertCurrent();
    if (this.#material.projectPath !== null && this.#material.projectPath !== projectPath) held();
  }

  matches(reference: ClaudeConnectionReference): boolean {
    this.assertCurrent();
    return isDeepStrictEqual(reference, this.reference);
  }

  environment(base: Readonly<Record<string, string>>): Record<string, string> {
    this.assertCurrent();
    if (this.#material.mode === 'api_key') {
      const environment: Record<string, string> = { ...base, ANTHROPIC_API_KEY: this.#material.apiKey };
      for (const key of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL'])
        delete environment[key];
      return environment;
    }
    return { ...base, ANTHROPIC_BASE_URL: this.#material.baseUrl,
      ANTHROPIC_AUTH_TOKEN: this.#material.authToken, ANTHROPIC_API_KEY: this.#material.apiKey ?? '',
      ...(this.#material.model ? { ANTHROPIC_MODEL: this.#material.model } : {}),
      ...(this.#material.smallFastModel ? { ANTHROPIC_SMALL_FAST_MODEL: this.#material.smallFastModel } : {}) };
  }
}
