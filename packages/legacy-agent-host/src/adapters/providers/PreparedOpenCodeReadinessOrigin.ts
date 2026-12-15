import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { dirname, isAbsolute, join, parse as parsePath, resolve, sep } from 'node:path';
import { types } from 'node:util';

import { localModelReadinessOriginSchema, readinessSourceReferenceSchema, ManagementCommandError } from '../../management/commandRecords.js';
import { managementDigest, managementValuesEqual } from '../../management/identity.js';
import { deriveSecretFingerprint, secretFingerprintsEqual } from '../../management/secretFingerprint.js';
import type { LocalModelReadinessOrigin, ReadinessSourceReference } from '../../management/commandRecords.js';
import type { OpenCodeManagementProfile } from '../../management/profile.js';

type Profile = Pick<OpenCodeManagementProfile, 'cwd'> & Partial<Pick<OpenCodeManagementProfile, 'profileId' | 'configRevision'>>;
type Observation = { identity: Record<string, unknown>; bytes: Buffer | null; raw: string | null };
type CapturedSource = { reference: ReadinessSourceReference; maximum: number; observed: Observation };
function held(): never { throw new ManagementCommandError('held'); }
const issue = Symbol('completed-readiness-origin');
const profileIdentity = (value: Profile) => ({ cwd: value.cwd, profileId: value.profileId, configRevision: value.configRevision });
const same = (left: Observation, right: Observation) => managementValuesEqual(left.identity, right.identity) &&
  (left.bytes === null ? right.bytes === null : right.bytes !== null && left.bytes.equals(right.bytes));

export function readinessOriginSources(origin: LocalModelReadinessOrigin): ReadinessSourceReference[] {
  const result = new Map<string, ReadinessSourceReference>();
  for (const source of [...origin.workspaces.flatMap(row => [
    ...row.project.sources, ...('notConsulted' in row.global ? [] : row.global.sources),
  ]), ...('notConsulted' in origin.approval ? [] : [origin.approval.source])]) {
    const previous = result.get(source.path);
    if (previous && !managementValuesEqual(previous, source)) held();
    result.set(source.path, source);
  }
  return [...result.values()];
}

/** One original physical observation. Raw bytes remain separate from decoded policy text. */
function observe(source: ReadinessSourceReference, maximum: number): Observation {
  const { path, root } = source;
  if (!isAbsolute(path) || resolve(path) !== path || !isAbsolute(root) || resolve(root) !== root ||
      path !== root && !path.startsWith(root.endsWith(sep) ? root : root + sep) || /[\0\r\n]/u.test(path + root) ||
      maximum < 1 || maximum > 1024 * 1024) return held();
  const locate = () => {
    const directories: unknown[] = [];
    let directory = parsePath(path).root;
    for (const part of ['', ...dirname(path).slice(directory.length).split(sep).filter(Boolean)]) {
      if (part) directory = join(directory, part);
      let stat;
      try { stat = lstatSync(directory); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return { identity: { directories, missing: directory }, file: undefined };
        throw error;
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) return held();
      directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]);
    }
    let file;
    try { file = lstatSync(path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { identity: { directories, missing: path }, file: undefined };
      throw error;
    }
    if (!file.isFile() || file.isSymbolicLink() || file.nlink < 1 || file.size > maximum) return held();
    return { identity: { directories, file: [
      file.dev, file.ino, file.mode, file.uid, file.size, file.mtimeMs, file.ctimeMs, file.nlink,
    ] }, file };
  };
  let fd: number | undefined;
  try {
    const before = locate();
    if (!before.file) {
      if (source.present || !managementValuesEqual(locate().identity, before.identity)) return held();
      return { identity: before.identity, bytes: null, raw: null };
    }
    if (!source.present) return held();
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const first = fstatSync(fd);
    if (!first.isFile() || first.dev !== before.file.dev || first.ino !== before.file.ino ||
        first.size > maximum || first.nlink < 1) return held();
    const bytes = Buffer.alloc(first.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, length);
      if (!count) break;
      length += count;
    }
    if (length > maximum || length !== first.size) return held();
    const after = fstatSync(fd), named = locate();
    if (after.dev !== first.dev || after.ino !== first.ino || after.size !== first.size ||
        after.mtimeMs !== first.mtimeMs || after.ctimeMs !== first.ctimeMs || after.nlink !== first.nlink ||
        !managementValuesEqual(named.identity, before.identity)) return held();
    const body = bytes.subarray(0, length);
    return { identity: before.identity, bytes: body, raw: new TextDecoder('utf-8', { fatal: true }).decode(body) };
  } catch { return held(); }
  finally { if (fd !== undefined) closeSync(fd); }
}

function assertLegacy(source: ReadinessSourceReference, value: Observation): void {
  if ('fingerprintKdf' in source || source.digest !== managementDigest({
    path: source.path, root: source.root, ...value.identity,
    ...(value.bytes === null ? {} : { bytes: createHash('sha256').update(value.bytes).digest('hex') }),
  })) held();
}
const material = (source: ReadinessSourceReference, value: Observation) => ({
  domain: 'agent-teams/readiness-source/v2', path: source.path, root: source.root,
  ...value.identity, bytes: value.bytes?.toString('base64') ?? null,
});

/** Retained reads require protected present material; absent-source metadata remains synchronous. */
export function readOpenCodeReadinessSource(source: ReadinessSourceReference, maximum: number,
  current: () => void, prepared?: PreparedOpenCodeReadinessOrigin): string | null {
  current();
  try {
    const reference = readinessSourceReferenceSchema.parse(source);
    if ('fingerprintKdf' in reference)
      return PreparedOpenCodeReadinessOrigin.read(prepared, reference, maximum);
    if (reference.present) held();
    const value = observe(reference, maximum);
    assertLegacy(reference, value);
    return value.raw;
  } finally { current(); }
}

async function captureSources(origin: LocalModelReadinessOrigin, current: () => void,
  assertPreparing: () => void, protectLegacy: boolean): Promise<CapturedSource[]> {
  const captures: CapturedSource[] = [];
  const check = () => {
    current();
    for (const item of captures)
      if (!same(item.observed, observe(item.reference, item.maximum))) held();
    current();
    const result: unknown = assertPreparing();
    if (result !== undefined) { void Promise.resolve(result).catch(() => {}); held(); }
    current();
  };
  const sources = readinessOriginSources(origin);
  // The previous source's closing check is also the next source's opening
  // check: no callback, I/O, or await occurs between those boundaries.
  if (sources.length) check();
  for (const source of sources) {
    const maximum = !('notConsulted' in origin.approval) && source.path === origin.approval.source.path
      ? 131072 : 1024 * 1024;
    if (source.present && !('fingerprintKdf' in source) && !protectLegacy) held();
    const value = observe(source, maximum);
    if (!('fingerprintKdf' in source)) assertLegacy(source, value);
    const item = { reference: source, maximum, observed: value };
    captures.push(item);
    if ('fingerprintKdf' in source || protectLegacy && source.present) {
      check();
      let proof;
      try { proof = await deriveSecretFingerprint(material(source, value),
        'fingerprintKdf' in source ? source.fingerprintKdf : undefined); }
      finally { check(); }
      if ('fingerprintKdf' in source && (!managementValuesEqual(proof.fingerprintKdf, source.fingerprintKdf) ||
          !secretFingerprintsEqual(proof.fingerprint, source.digest))) held();
      item.reference = { path: source.path, root: source.root, present: true,
        digest: proof.fingerprint, fingerprintKdf: proof.fingerprintKdf };
    }
    check();
  }
  return captures;
}

/** Completed byte verification only; actual existing owners still authorize every operation. */
export class PreparedOpenCodeReadinessOrigin {
  readonly #origin: LocalModelReadinessOrigin;
  readonly #profile: ReturnType<typeof profileIdentity>;
  readonly #providerId: string;
  readonly #sources: readonly CapturedSource[];
  readonly #current: () => void;
  #lost = false;
  private constructor(token: symbol, origin: LocalModelReadinessOrigin, profile: Profile, providerId: string,
    sources: readonly CapturedSource[], current: () => void) {
    if (token !== issue) held();
    this.#origin = structuredClone(origin); this.#profile = profileIdentity(profile);
    this.#providerId = providerId; this.#sources = sources; this.#current = current;
    Object.freeze(this);
  }
  static is(value: unknown): value is PreparedOpenCodeReadinessOrigin {
    return typeof value === 'object' && value !== null && #sources in value;
  }
  static async prepare(raw: LocalModelReadinessOrigin, profile: Profile, providerId: string,
    isCurrent: () => boolean, assertPreparing: () => void,
    retained?: PreparedOpenCodeReadinessOrigin): Promise<PreparedOpenCodeReadinessOrigin | undefined> {
    const origin = localModelReadinessOriginSchema.parse(raw), selected = profileIdentity(profile);
    const references = readinessOriginSources(origin);
    if (references.some(source => source.present && !('fingerprintKdf' in source))) held();
    if (!references.some(source => 'fingerprintKdf' in source)) {
      if (retained !== undefined) held();
      return undefined;
    }
    let lost = false;
    const current = () => {
      if (lost) held();
      try {
        if (!isCurrent() || !managementValuesEqual(raw, origin) ||
            !managementValuesEqual(profileIdentity(profile), selected)) held();
      } catch (error) { lost = true; throw error; }
    };
    current();
    const sources = retained === undefined
      ? await captureSources(origin, current, assertPreparing, false)
      : this.requalifySources(retained, origin, profile, providerId, current, assertPreparing);
    current();
    return new PreparedOpenCodeReadinessOrigin(issue, origin, profile, providerId, sources, current);
  }
  /** Reuse only the exact completed source KDF witness, never its profile or allocation authority.
   * The new member has its own current/preparing guards and receives a newly bound nominal.
   * Read all original bytes again, including absences, on both sides of the preparation callback.
   */
  private static requalifySources(retained: unknown, origin: LocalModelReadinessOrigin,
    profile: Profile, providerId: string, current: () => void, assertPreparing: () => void): CapturedSource[] {
    if (!PreparedOpenCodeReadinessOrigin.is(retained)) held();
    retained.#check();
    if (!managementValuesEqual(retained.#origin, origin) ||
        retained.#profile.cwd !== profile.cwd || retained.#providerId !== providerId) held();
    const check = () => {
      current();
      const result: unknown = assertPreparing();
      if (result !== undefined) { void Promise.resolve(result).catch(() => {}); held(); }
      current();
      retained.#check();
    };
    const read = (item: CapturedSource): CapturedSource => {
      try {
        const observed = observe(item.reference, item.maximum);
        if (!same(item.observed, observed)) held();
        return { reference: item.reference, maximum: item.maximum, observed };
      } catch (error) {
        retained.#lost = true;
        throw error;
      }
    };
    check();
    const captures = retained.#sources.map(read);
    check();
    const verified = captures.map(read);
    current();
    retained.#check();
    return verified;
  }
  static assert(value: unknown, origin: LocalModelReadinessOrigin, profile: Profile, providerId: string): void {
    if (!PreparedOpenCodeReadinessOrigin.is(value)) held();
    value.#check();
    if (!managementValuesEqual(value.#origin, origin) || !managementValuesEqual(value.#profile, profileIdentity(profile)) ||
        value.#providerId !== providerId) held();
  }
  static assertInput(value: unknown, origin: LocalModelReadinessOrigin,
    input: { profileId: string; configRevision: string; providerId: string }): void {
    if (!PreparedOpenCodeReadinessOrigin.is(value)) held();
    value.#check();
    if (!managementValuesEqual(value.#origin, origin) || value.#profile.profileId !== input.profileId ||
        value.#profile.configRevision !== input.configRevision || value.#providerId !== input.providerId) held();
  }
  static read(value: unknown, reference: ReadinessSourceReference, maximum: number): string | null {
    if (!PreparedOpenCodeReadinessOrigin.is(value)) held();
    value.#check();
    try {
      const source = value.#sources.find(item => item.reference.path === reference.path);
      if (!source || source.maximum !== maximum || !managementValuesEqual(reference, source.reference)) held();
      const observed = observe(reference, maximum);
      if (!same(source.observed, observed)) held();
      value.#check();
      return observed.raw;
    } catch (error) { value.#lost = true; throw error; }
  }
  #check(): void {
    if (this.#lost) held();
    try { this.#current(); if (this.#lost) held(); } catch (error) { this.#lost = true; throw error; }
  }
}

/** Only the new child receives these values; the caller retains its exact actual parent/child records. */
export async function protectRetainedReadinessOrigin(raw: LocalModelReadinessOrigin,
  assertOriginal: () => void, retained?: LocalModelReadinessOrigin): Promise<LocalModelReadinessOrigin> {
  const original = localModelReadinessOriginSchema.parse(raw);
  const current = () => { assertOriginal(); if (!managementValuesEqual(raw, original)) held(); };
  current();
  // The actual retained child is verified by its existing account/read bracket. Preserve its
  // descriptor and anchor verbatim; a replay must not issue a replacement salt or rewrite a row.
  if (retained !== undefined) {
    const child = localModelReadinessOriginSchema.parse(retained);
    const layout = (value: LocalModelReadinessOrigin) => mapSources(value, source => source.present
      ? { path: source.path, root: source.root, present: source.present } : source);
    if (!managementValuesEqual(layout(original), layout(child))) held();
    current();
    return child;
  }
  const captures = await captureSources(original, current, assertOriginal, true);
  current();
  const replace = (source: ReadinessSourceReference) =>
    structuredClone(captures.find(item => item.reference.path === source.path)?.reference ?? held());
  return localModelReadinessOriginSchema.parse(mapSources(original, replace));
}
function mapSources(origin: LocalModelReadinessOrigin, replace: (source: ReadinessSourceReference) => unknown) {
  return { ...origin,
    workspaces: origin.workspaces.map(row => ({ ...row,
      project: { ...row.project, sources: row.project.sources.map(replace) },
      global: 'notConsulted' in row.global ? row.global : { ...row.global, sources: row.global.sources.map(replace) },
    })), approval: 'notConsulted' in origin.approval ? origin.approval
      : { ...origin.approval, source: replace(origin.approval.source) },
  };
}

export function bindPreparedReadinessOrigin<T extends object>(factory: T,
  value: PreparedOpenCodeReadinessOrigin | undefined): T {
  if (typeof factory !== 'function' || types.isProxy(factory)) held();
  if (value !== undefined) {
    if (!PreparedOpenCodeReadinessOrigin.is(value)) held();
    Object.defineProperty(factory, 'readinessOrigin', { value });
  }
  return factory;
}
export function preparedReadinessOrigin(factory: object): PreparedOpenCodeReadinessOrigin | undefined {
  if (typeof factory !== 'function' || types.isProxy(factory)) held();
  const descriptor = Object.getOwnPropertyDescriptor(factory, 'readinessOrigin');
  if (descriptor === undefined) return undefined;
  if (!Object.hasOwn(descriptor, 'value') || descriptor.writable || descriptor.configurable || descriptor.enumerable ||
      !PreparedOpenCodeReadinessOrigin.is(descriptor.value)) held();
  return descriptor.value;
}

export function assertReadinessOriginAdmission(origin: LocalModelReadinessOrigin,
  input: { profileId: string; configRevision: string; providerId: string },
  prepared: PreparedOpenCodeReadinessOrigin | undefined, _fresh: boolean): void {
  const sources = readinessOriginSources(localModelReadinessOriginSchema.parse(origin));
  if (sources.some(source => source.present && !('fingerprintKdf' in source))) held();
  if (sources.some(source => 'fingerprintKdf' in source))
    PreparedOpenCodeReadinessOrigin.assertInput(prepared, origin, input);
}
