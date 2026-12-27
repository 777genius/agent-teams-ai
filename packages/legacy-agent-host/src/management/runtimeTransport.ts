import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { deriveProtectedMaterialFingerprint } from './deriveProtectedMaterialFingerprint.js';
import { secretFingerprintKdfSchema } from './secretFingerprint.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';

export const runtimeTransportKeys = Object.freeze([
  'HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy',
  'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE',
] as const);
type Key = (typeof runtimeTransportKeys)[number];
export type RuntimeTransportEnvironment = Partial<Record<Key, string>>;
const platformSchema = z.enum(['linux', 'darwin', 'win32']);
export type RuntimeTransportPlatform = z.infer<typeof platformSchema>;
const value = z.string().max(64 * 1024).refine(text => !text.includes('\0'));
const environmentSchema = z.object({
  HTTP_PROXY: value.optional(), http_proxy: value.optional(),
  HTTPS_PROXY: value.optional(), https_proxy: value.optional(),
  NO_PROXY: value.optional(), no_proxy: value.optional(), SSL_CERT_FILE: value.optional(),
  NODE_EXTRA_CA_CERTS: value.optional(), REQUESTS_CA_BUNDLE: value.optional(), CURL_CA_BUNDLE: value.optional(),
}).strict();
export const runtimeTransportMaterialSchema = z.object({
  version: z.literal(1), platform: platformSchema, environment: environmentSchema,
}).strict();
export type RuntimeTransportMaterial = z.infer<typeof runtimeTransportMaterialSchema>;
export const runtimeTransportSeedSchema = z.object({
  provider: z.enum(['claude', 'codex', 'opencode']),
  profileId: z.string().min(1).max(256), configRevision: z.string().min(1).max(256),
}).strict();
export type RuntimeTransportSeed = z.infer<typeof runtimeTransportSeedSchema>;
export const runtimeTransportReferenceSchema = z.object({
  version: z.literal(1), fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  fingerprintKdf: secretFingerprintKdfSchema,
}).strict();
export type RuntimeTransportReference = z.infer<typeof runtimeTransportReferenceSchema>;
export interface CapturedRuntimeTransport {
  readonly material: RuntimeTransportMaterial;
  assertCurrent(): void;
}
export class RuntimeTransportError extends Error {
  readonly code = 'held';
  constructor() { super('Captured runtime transport unavailable'); }
}
const held = (): never => { throw new RuntimeTransportError(); };
const synchronous = (result: unknown): void => {
  if (result === undefined) return;
  void Promise.resolve(result).catch(() => {});
  held();
};

/** Effective values from Main's process-then-shell merge; no other environment value is read. */
export function projectRuntimeTransportEnvironment(
  processEnvironment: Readonly<Record<string, string | undefined>>,
  shellEnvironment: Readonly<Record<string, string | undefined>> | null | undefined,
  platform: RuntimeTransportPlatform,
): RuntimeTransportEnvironment {
  const processKeys = Object.keys(processEnvironment), shellKeys = Object.keys(shellEnvironment ?? {});
  const names = [...new Set([...processKeys, ...shellKeys])];
  if (platform === 'win32') names.sort();
  const shell = new Set(shellKeys), seen = new Set<string>();
  const result: RuntimeTransportEnvironment = {};
  for (const name of names) {
    const canonical = platform === 'win32' ? name.toUpperCase() : name;
    const key = runtimeTransportKeys.find(candidate => candidate === canonical);
    if (key === undefined || (platform === 'win32' && seen.has(canonical))) continue;
    seen.add(canonical);
    // Node de-duplicates Windows names before omitting undefined; empty still overrides.
    const selected = shell.has(name) ? shellEnvironment![name] : processEnvironment[name];
    if (selected !== undefined) {
      if (!value.safeParse(selected).success) held();
      result[key] = selected;
    }
  }
  return result;
}

/** New ref-bearing durable copies keep only non-transport entries; old seeds remain untouched. */
export function withoutRuntimeTransportEnvironment(
  base: Readonly<Record<string, string>>, platform: RuntimeTransportPlatform,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of Object.keys(base)) {
    const key = platform === 'win32' ? name.toUpperCase() : name;
    if (runtimeTransportKeys.some(candidate => candidate === key)) continue;
    const value = base[name];
    if (value !== undefined) result[name] = value;
  }
  return result;
}

function captureMaterial(raw: unknown): RuntimeTransportMaterial {
  const parsed = runtimeTransportMaterialSchema.safeParse(structuredClone(raw));
  if (!parsed.success || !isDeepStrictEqual(parsed.data.environment,
    projectRuntimeTransportEnvironment(parsed.data.environment, undefined, parsed.data.platform))) return held();
  return parsed.data;
}

/** Existing profile/operation owns this immutable value; no registry, process or clock is introduced. */
export class PreparedRuntimeTransport {
  readonly reference: Readonly<RuntimeTransportReference>;
  readonly #material: RuntimeTransportMaterial;
  readonly #seed: RuntimeTransportSeed;
  readonly #current: () => void;
  private constructor(material: RuntimeTransportMaterial, seed: RuntimeTransportSeed,
    reference: RuntimeTransportReference, current: () => void) {
    this.#material = Object.freeze({ ...material, environment: Object.freeze({ ...material.environment }) });
    this.#seed = Object.freeze({ ...seed });
    this.#current = current;
    this.reference = Object.freeze({ ...reference, fingerprintKdf: Object.freeze({ ...reference.fingerprintKdf }) });
    Object.freeze(this);
  }

  static async prepare(raw: unknown, rawSeed: RuntimeTransportSeed,
    identity: CapturedHostFingerprintIdentity, assertCurrent: () => void,
    assertPreparing: () => void = () => {}): Promise<PreparedRuntimeTransport> {
    const material = captureMaterial(raw), parsedSeed = runtimeTransportSeedSchema.safeParse(structuredClone(rawSeed));
    if (!parsedSeed.success || material.platform !== process.platform) return held();
    const seed = parsedSeed.data;
    let lost = false;
    const current = () => {
      if (lost) held();
      try { synchronous(assertCurrent()); synchronous(identity.assertCurrent()); }
      catch (error) { lost = true; throw error; }
    };
    const preparing = () => { current(); synchronous(assertPreparing()); current(); };
    preparing();
    const proof = await deriveProtectedMaterialFingerprint({
      domain: 'agent-teams/runtime-transport/v1',
      owner: { ownerId: identity.value.ownerId, profileId: identity.value.profileId },
      seed, material,
    }, identity.value.fingerprintKdf, preparing);
    preparing();
    return new PreparedRuntimeTransport(material, seed, { version: 1, ...proof }, current);
  }

  assertCurrent(): void { this.#current(); }
  assertSeed(seed: RuntimeTransportSeed): void {
    this.assertCurrent();
    if (!isDeepStrictEqual(seed, this.#seed)) held();
    this.assertCurrent();
  }
  assertProvider(provider: RuntimeTransportSeed['provider']): void {
    this.assertCurrent();
    if (provider !== this.#seed.provider) held();
    this.assertCurrent();
  }
  matchesPrepared(other: PreparedRuntimeTransport): boolean {
    this.assertCurrent();
    if (!(other instanceof PreparedRuntimeTransport)) return held();
    other.assertCurrent();
    const matches = isDeepStrictEqual(this.reference, other.reference) &&
      isDeepStrictEqual(this.#seed, other.#seed) && isDeepStrictEqual(this.#material, other.#material);
    other.assertCurrent();
    this.assertCurrent();
    return matches;
  }
  matches(reference: RuntimeTransportReference): boolean {
    this.assertCurrent();
    const matches = isDeepStrictEqual(reference, this.reference);
    this.assertCurrent();
    return matches;
  }
  matchesMaterial(raw: unknown, seed: RuntimeTransportSeed): boolean {
    this.assertSeed(seed);
    const matches = isDeepStrictEqual(captureMaterial(raw), this.#material);
    this.assertCurrent();
    return matches;
  }
  environment(base: Readonly<Record<string, string>>): Record<string, string> {
    this.assertCurrent();
    const environment = withoutRuntimeTransportEnvironment(base, this.#material.platform);
    Object.assign(environment, this.#material.environment);
    this.assertCurrent();
    return environment;
  }
}
