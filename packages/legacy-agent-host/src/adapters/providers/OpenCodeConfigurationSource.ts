import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, isAbsolute, join, parse as parsePath, resolve, sep } from 'node:path';

import { getNodeValue, parseTree } from 'jsonc-parser';

import {
  legacyOpenCodeConfigurationReferenceSchema,
  openCodeConfigurationReferenceSchema,
  protectedOpenCodeConfigurationReferenceSchema,
} from '../../composition/openCodeConfigurationReference.js';
import { ManagementCommandError } from '../../management/commandRecords.js';
import { deriveProtectedMaterialFingerprint } from '../../management/deriveProtectedMaterialFingerprint.js';
import { managementDigest, managementValuesEqual } from '../../management/identity.js';
import { secretFingerprintKdfSchema, secretFingerprintsEqual } from '../../management/secretFingerprint.js';
import { passCheck, verificationInterval } from '../fs/verificationPass.js';

import type { Node as JsoncNode, ParseError } from 'jsonc-parser';
import type {
  LegacyOpenCodeConfigurationReference,
  OpenCodeConfigurationReference,
  ProtectedOpenCodeConfigurationReference,
} from '../../composition/openCodeConfigurationReference.js';
import type { SecretFingerprintKdf } from '../../management/secretFingerprint.js';

interface Input {
  readonly cwd: string;
  readonly environment: Readonly<Record<string, string>>;
}
type Config = Record<string, unknown>;
type KeySource = { kind: 'file'; path: string; digest: string } | { kind: 'inline'; digest: string };
export type OpenCodeConfigurationKeyOrigin = Readonly<KeySource & { value: unknown }>;
const maximum = 1024 * 1024;
const record = (value: unknown): value is Config =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

export class OpenCodeConfigurationError extends ManagementCommandError {
  constructor(readonly reason: 'configuration-invalid' | 'configuration-changed') {
    super(reason === 'configuration-invalid' ? 'invalid' : 'held');
  }
}
function invalid(): never {
  throw new OpenCodeConfigurationError('configuration-invalid');
}
function changed(): never {
  throw new OpenCodeConfigurationError('configuration-changed');
}

/** Donor precedence: canonical HOME, XDG, explicit file, inline, then project JSON/JSONC. */
function sources(input: Input, scope: 'global' | 'project') {
  const environment = { ...input.environment };
  const value = (name: string, trim = true) => {
    const matches = Object.keys(environment).filter((key) => key.toUpperCase() === name);
    if (matches.length > 1) invalid();
    const raw = matches[0] ? environment[matches[0]] : undefined;
    return trim ? raw?.trim() : raw;
  };
  const home = value('HOME') || value('USERPROFILE');
  const xdg = value('XDG_CONFIG_HOME') || (home ? join(home, '.config') : undefined);
  if (!home || !xdg || !isAbsolute(home) || !isAbsolute(xdg) || !isAbsolute(input.cwd)) invalid();
  const explicit = value('OPENCODE_CONFIG');
  const global = [
    ...new Set([
      ...[join(home, '.config'), xdg].flatMap((root) =>
        ['opencode.json', 'opencode.jsonc'].map((name) => resolve(root, 'opencode', name))
      ),
      ...(explicit ? [resolve(home, explicit)] : []),
    ]),
  ];
  const project =
    scope === 'project'
      ? ['opencode.json', 'opencode.jsonc'].map((name) => resolve(input.cwd, name))
      : [];
  // Keep project at the end even if an explicit global path named the same file.
  const files = [...global.filter((path) => !project.includes(path)), ...project];
  const inline = value('OPENCODE_CONFIG_CONTENT');
  return { files, projectStart: files.length - project.length, inline,
    rawInline: value('OPENCODE_CONFIG_CONTENT', false), home, xdg, configDir: value('OPENCODE_CONFIG_DIR') };
}

/** Read-only donor paths may contain links; their original mapping belongs to the capture. */
function readSource(path: string) {
  let fd: number | undefined;
  const locate = () => {
    const identities: unknown[] = [];
    const root = parsePath(path).root;
    let directory = root;
    for (const part of dirname(path).slice(root.length).split(sep).filter(Boolean)) {
      directory = join(directory, part);
      let stat;
      try {
        stat = lstatSync(directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return {
            identity: { path, identities, missing: directory },
          };
        throw error;
      }
      if (stat.isSymbolicLink()) {
        const target = realpathSync(directory),
          resolved = lstatSync(target);
        if (!resolved.isDirectory()) invalid();
        identities.push([directory, stat.dev, stat.ino, target, resolved.dev, resolved.ino]);
      } else {
        if (!stat.isDirectory()) invalid();
        identities.push([directory, stat.dev, stat.ino]);
      }
    }
    let entry;
    try {
      entry = lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { identity: { path, identities, missing: path } };
      throw error;
    }
    const target = realpathSync(path),
      file = lstatSync(target);
    if (!file.isFile() || file.isSymbolicLink() || file.size > maximum) invalid();
    return {
      target,
      file,
      identity: {
        path,
        identities,
        ...(target === path ? {} : { target }),
        ...(entry.isSymbolicLink() ? { link: [entry.dev, entry.ino] } : {}),
        file: [file.dev, file.ino, file.mode, file.uid],
      },
    };
  };
  try {
    const original = locate();
    // An absent document contributes no configuration. OpenCode creates its own config
    // directory on startup, so absence must not depend on which ancestors exist yet.
    if (!original.target || !original.file) {
      const identity = { path, missing: path };
      return { identity, digest: managementDigest(identity), bytes: undefined };
    }
    const identity = managementDigest(original.identity);
    // Follow the captured config reference once, then open only its canonical file.
    fd = openSync(original.target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const before = fstatSync(fd);
    if (
      !before.isFile() ||
      before.dev !== original.file.dev ||
      before.ino !== original.file.ino ||
      before.size > maximum
    )
      changed();
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) changed();
      offset += count;
    }
    if (readSync(fd, Buffer.alloc(1), 0, 1, offset) !== 0) changed();
    const after = fstatSync(fd),
      current = locate();
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      managementDigest(current.identity) !== identity
    )
      changed();
    return {
      identity: original.identity,
      digest: managementDigest({
        ...original.identity,
        bytes: hash(bytes),
      }),
      bytes,
    };
  } catch (error) {
    if (error instanceof OpenCodeConfigurationError) throw error;
    return invalid();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function parse(bytes: string | Buffer): Config {
  let raw: string;
  try {
    raw =
      typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return invalid();
  }
  if (Buffer.byteLength(raw) > maximum) invalid();
  if (!raw.trim()) return {};
  const errors: ParseError[] = [];
  const tree = parseTree(raw, errors, { allowTrailingComma: true, disallowComments: false });
  if (!tree || tree.type !== 'object' || errors.length) invalid();
  const visit = (node: JsoncNode, depth: number) => {
    if (depth > 64) invalid();
    if (node.type === 'number' && !Number.isFinite(node.value)) invalid();
    if (node.type === 'object') {
      const keys = node.children?.map((property) => property.children?.[0]?.value as unknown) ?? [];
      if (new Set(keys).size !== keys.length) invalid();
    }
    for (const child of node.children ?? []) visit(child, depth + 1);
  };
  visit(tree, 0);
  const result: unknown = getNodeValue(tree);
  if (!record(result)) invalid();
  return result;
}

function merge(base: Config, override: Config): Config {
  return Object.fromEntries(
    [...new Set([...Object.keys(base), ...Object.keys(override)])].map((key) => {
      const next = override[key];
      return [
        key,
        !Object.hasOwn(override, key)
          ? base[key]
          : record(base[key]) && record(next)
            ? merge(base[key], next)
            : next,
      ];
    })
  );
}

/** System-managed OpenCode files; they load after inline and project data and cannot be isolated. */
export function openCodeManagedConfigurationPaths(environment: Readonly<Record<string, string>>): string[] {
  const system = process.platform === 'win32' ? join(environment.ProgramData || 'C:\\ProgramData', 'opencode')
    : process.platform === 'darwin' ? '/Library/Application Support/opencode' : '/etc/opencode';
  const managed = ['opencode.json', 'opencode.jsonc'].map((name) => join(system, name));
  if (process.platform === 'darwin') {
    let username: string;
    try { username = userInfo().username || 'user'; } catch { username = 'user'; }
    managed.push(join('/Library/Managed Preferences', username, 'ai.opencode.managed.plist'),
      '/Library/Managed Preferences/ai.opencode.managed.plist');
  }
  return managed;
}

const present = (path: string) => {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
};

/**
 * Provider ids of every non-project layer OpenCode merges. HOME/XDG `config.json`/`opencode.json[c]`,
 * OPENCODE_CONFIG and inline content are read; layers this module cannot read the same way
 * (OPENCODE_CONFIG_DIR, ~/.opencode, the legacy TOML `config`, managed files) throw when present, so
 * callers fail closed. Any unreadable or unparsable layer throws too. OPENCODE_TEST_* variables
 * (for example OPENCODE_TEST_HOME, OPENCODE_TEST_MANAGED_CONFIG_DIR) relocate layers, so they refuse.
 *
 * Accepted gap: the organization config of an active OpenCode account lives in the native database
 * and is deep-merged after inline and project data. It is not read here; a project entry with the same
 * id is merged with it rather than replaced, so its fields can combine with the project endpoint.
 */
export function nonProjectOpenCodeProviderIds(input: Input): ReadonlySet<string> {
  const { files, inline, home, xdg, configDir } = sources(input, 'global');
  const roots = [...new Set([join(home!, '.config'), xdg!])].map((root) => resolve(root, 'opencode'));
  if (
    configDir ||
    Object.keys(input.environment).some((key) => key.toUpperCase().startsWith('OPENCODE_TEST_')) ||
    ['opencode.json', 'opencode.jsonc'].some((name) => present(join(home!, '.opencode', name))) ||
    roots.some((root) => present(join(root, 'config'))) ||
    openCodeManagedConfigurationPaths(input.environment).some(present)
  )
    invalid();
  const ids = new Set<string>();
  const add = (config: Config) => {
    if (config.provider === undefined) return;
    if (!record(config.provider)) invalid();
    for (const id of Object.keys(config.provider)) ids.add(id);
  };
  for (const path of [...roots.map((root) => join(root, 'config.json')), ...files]) {
    const { bytes } = readSource(path);
    if (bytes !== undefined) add(parse(bytes));
  }
  if (inline) add(parse(inline));
  return ids;
}

/** The historical witness is private transient comparison material unless an actual old original owns it. */
function captureOriginalConfiguration(
  raw: Input,
  expected?: LegacyOpenCodeConfigurationReference,
  ownerCurrent: () => boolean = () => true,
  scope: 'global' | 'project' = expected?.scope ?? 'project',
  inspectCaptured?: (config: Config) => undefined
) {
  const input = structuredClone(raw),
    selected = sources(input, scope);
  const read = () => {
    if (!ownerCurrent()) changed();
    const files = selected.files.map((path) => ({ path, ...readSource(path) }));
    const reference = legacyOpenCodeConfigurationReferenceSchema.parse({
      scope,
      files: files.map(({ path, digest }) => ({ path, digest })),
      inlineDigest: selected.inline === undefined ? null : hash(selected.inline),
    });
    if (!ownerCurrent()) changed();
    return { files, reference };
  };
  const original = read(),
    fingerprint = managementDigest(original.reference);
  if (
    expected &&
    fingerprint !== managementDigest(legacyOpenCodeConfigurationReferenceSchema.parse(expected))
  )
    changed();
  const isCurrent = () => {
    try {
      return managementDigest(read().reference) === fingerprint;
    } catch {
      return false;
    }
  };
  let config: Config = {};
  const documents: { value: Config; origin: KeySource }[] = [];
  const apply = (value: Config, origin: KeySource) => {
    documents.push({ value, origin });
    config = merge(config, value);
  };
  for (let index = 0; index <= original.files.length; index++) {
    if (index === selected.projectStart && selected.inline !== undefined)
      apply(parse(selected.inline), { kind: 'inline', digest: hash(selected.inline) });
    const file = original.files[index];
    if (file?.bytes !== undefined)
      apply(parse(file.bytes), { kind: 'file', path: file.path, digest: file.digest });
  }
  // The synchronous consumer receives its own clone inside the original closing freshness check.
  inspectCaptured?.(structuredClone(config));
  if (!isCurrent()) changed();
  const material = {
    domain: 'agent-teams/opencode-configuration-source/v2', scope,
    files: original.files.map(({ path, identity, bytes }) => ({
      path, identity, bytes: bytes === undefined ? null : bytes.toString('base64'),
    })),
    inline: selected.rawInline ?? null,
  };
  const captured = Object.freeze({
    reference: structuredClone(original.reference),
    digest: fingerprint,
    isCurrent,
    /** Pure joins to the already captured documents; callers retain the original freshness checks. */
    matchesConfiguration: (value: unknown) => managementValuesEqual(value, config),
    selectedKeyOrigin: (providerId: string): OpenCodeConfigurationKeyOrigin | undefined => {
      if (!ownerCurrent()) changed();
      let origin: OpenCodeConfigurationKeyOrigin | undefined;
      const parts = ['provider', providerId, 'options', 'apiKey'];
      for (const document of documents) {
        let value: unknown = document.value;
        for (let index = 0; index < parts.length; index++) {
          if (!record(value)) { origin = undefined; break; }
          const part = parts[index]!;
          if (!Object.hasOwn(value, part)) break;
          value = value[part];
          if (index === parts.length - 1)
            origin = { ...document.origin, value: structuredClone(value) };
        }
      }
      const provider = record(config.provider) ? config.provider[providerId] : undefined;
      const options = record(provider) && record(provider.options) ? provider.options : undefined;
      if (origin && (!options || !Object.hasOwn(options, 'apiKey') ||
          !managementValuesEqual(origin.value, options.apiKey))) changed();
      if (!ownerCurrent()) changed();
      return origin;
    },
    read: () => {
      if (!isCurrent()) changed();
      return structuredClone(config);
    },
    readMaterial: () => {
      if (!isCurrent()) changed();
      const value = structuredClone(material);
      if (!isCurrent()) changed();
      return value;
    },
  });
  return { captured, material };
}

type LegacyCapture = ReturnType<typeof captureOriginalConfiguration>['captured'];
export type CapturedOpenCodeConfigurationSource = Omit<LegacyCapture, 'reference'> & {
  readonly reference: OpenCodeConfigurationReference;
  readonly prepared?: PreparedOpenCodeConfigurationSource;
};
const preparedToken = Symbol('prepared-opencode-configuration-source');
const inputValue = (value: Input): Input => ({ cwd: value.cwd, environment: { ...value.environment } });
function checkVoid(check: () => void): void {
  const result: unknown = check();
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    changed();
  }
}

/** One original capture. A stored fingerprint never substitutes for this nominal during a sync read. */
export class PreparedOpenCodeConfigurationSource {
  readonly #input: Input;
  readonly #source: LegacyCapture;
  readonly #reference: ProtectedOpenCodeConfigurationReference;
  readonly #original: () => void;
  #lost = false;

  private constructor(token: symbol, input: Input, source: LegacyCapture,
    reference: ProtectedOpenCodeConfigurationReference, original: () => void) {
    if (token !== preparedToken) changed();
    this.#input = input;
    this.#source = source;
    this.#reference = reference;
    this.#original = original;
    Object.freeze(this);
  }

  static fresh(raw: Input, descriptor: SecretFingerprintKdf, ownerCurrent: () => boolean,
    assertPreparing: () => void, scope: 'global' | 'project' = 'project') {
    return this.prepare(raw, descriptor, ownerCurrent, assertPreparing, scope);
  }

  static retained(raw: Input, expected: ProtectedOpenCodeConfigurationReference,
    ownerCurrent: () => boolean, assertPreparing: () => void) {
    const reference = protectedOpenCodeConfigurationReferenceSchema.parse(expected);
    return this.prepare(raw, expected.fingerprintKdf, ownerCurrent, assertPreparing,
      reference.scope, expected);
  }

  private static async prepare(raw: Input, descriptor: SecretFingerprintKdf,
    ownerCurrent: () => boolean, assertPreparing: () => void, scope: 'global' | 'project',
    expected?: ProtectedOpenCodeConfigurationReference): Promise<PreparedOpenCodeConfigurationSource> {
    const input = structuredClone(inputValue(raw));
    const originalDescriptor = secretFingerprintKdfSchema.parse(descriptor);
    const originalReference = expected && protectedOpenCodeConfigurationReferenceSchema.parse(expected);
    const { captured, material } = captureOriginalConfiguration(input, undefined, ownerCurrent, scope);
    const unchanged = () => managementValuesEqual(inputValue(raw), input) &&
      managementValuesEqual(descriptor, originalDescriptor) &&
      managementValuesEqual(expected ?? null, originalReference ?? null);
    // captured.isCurrent() brackets its read of the original files with an owner check on both
    // sides, so a separate owner check next to it would add nothing: only in-memory comparisons run
    // between them. Both checks are physical on the first read of a verification pass; later reads
    // in the same pass may share that pass's owner verdict (verificationPass.ts).
    // isCurrent() turns every failure, including an error thrown by ownerCurrent itself or by a
    // file read, into `false`, so stable() reports all of them as a configuration change.
    const stable = () => {
      if (!unchanged() || !captured.isCurrent()) changed();
      if (!unchanged()) changed();
    };
    // assertPreparing is foreign: the closing check after it never joins an earlier observation.
    const current = () => {
      stable();
      try { checkVoid(assertPreparing); } finally { verificationInterval(); stable(); }
    };
    current();
    const proof = await deriveProtectedMaterialFingerprint(material, originalDescriptor, current);
    current();
    if (!managementValuesEqual(proof.fingerprintKdf, originalDescriptor) ||
        originalReference && !secretFingerprintsEqual(proof.fingerprint, originalReference.fingerprint)) changed();
    const reference = protectedOpenCodeConfigurationReferenceSchema.parse({ version: 2, scope, ...proof });
    return new PreparedOpenCodeConfigurationSource(preparedToken, input, captured, reference, stable);
  }

  get reference(): ProtectedOpenCodeConfigurationReference {
    this.#assertCurrent();
    return structuredClone(this.#reference);
  }

  assertCurrent(): void {
    this.#assertCurrent();
  }

  #assertCurrent(): void {
    if (!(#source in this) || this.#lost) changed();
    try { this.#original(); if (this.#lost) changed(); }
    catch (error) { this.#lost = true; throw error; }
  }

  capture(raw: Input, expected: ProtectedOpenCodeConfigurationReference,
    ownerCurrent: () => boolean, scope: 'global' | 'project', inspectCaptured?: (config: Config) => undefined
  ): CapturedOpenCodeConfigurationSource {
    if (typeof this !== 'object' || this === null || !(#source in this) ||
        !managementValuesEqual(inputValue(raw), this.#input) ||
        !managementValuesEqual(expected, this.#reference) || scope !== this.#reference.scope) changed();
    // One verdict per verification pass; outside a pass every call observes again. Both
    // #assertCurrent() calls read the original files physically, before and after the owner check.
    const current = (): void => passCheck(current, () => {
      this.#assertCurrent();
      if (!ownerCurrent() || !managementValuesEqual(inputValue(raw), this.#input) ||
          !managementValuesEqual(expected, this.#reference)) changed();
      this.#assertCurrent();
      if (!managementValuesEqual(inputValue(raw), this.#input) ||
          !managementValuesEqual(expected, this.#reference)) changed();
    });
    const isCurrent = () => { try { current(); return true; } catch { return false; } };
    if (inspectCaptured !== undefined) {
      current();
      inspectCaptured(this.#source.read());
      verificationInterval(); // Foreign inspection: the closing check observes the originals again.
    }
    current();
    return Object.freeze({
      reference: structuredClone(this.#reference),
      digest: managementDigest(this.#reference),
      prepared: this,
      isCurrent,
      matchesConfiguration: this.#source.matchesConfiguration,
      selectedKeyOrigin: (providerId: string) => {
        current();
        const value = this.#source.selectedKeyOrigin(providerId);
        current();
        return value;
      },
      read: () => { current(); const value = this.#source.read(); current(); return value; },
      readMaterial: () => { current(); const value = this.#source.readMaterial(); current(); return value; },
    });
  }
}
const readPreparedConfiguration = PreparedOpenCodeConfigurationSource.prototype.capture;

/** Fresh transient capture feeds preparation; a retained original requires its completed protected capture. */
export function captureOpenCodeConfigurationSource(raw: Input, expected?: LegacyOpenCodeConfigurationReference,
  ownerCurrent?: () => boolean, scope?: 'global' | 'project', inspectCaptured?: (config: Config) => undefined,
  prepared?: PreparedOpenCodeConfigurationSource): LegacyCapture;
export function captureOpenCodeConfigurationSource(raw: Input, expected: OpenCodeConfigurationReference | undefined,
  ownerCurrent?: () => boolean, scope?: 'global' | 'project', inspectCaptured?: (config: Config) => undefined,
  prepared?: PreparedOpenCodeConfigurationSource): CapturedOpenCodeConfigurationSource;
export function captureOpenCodeConfigurationSource(raw: Input, expected?: OpenCodeConfigurationReference,
  ownerCurrent: () => boolean = () => true, scope: 'global' | 'project' = expected?.scope ?? 'project',
  inspectCaptured?: (config: Config) => undefined, prepared?: PreparedOpenCodeConfigurationSource
): CapturedOpenCodeConfigurationSource {
  const reference = expected === undefined ? undefined : openCodeConfigurationReferenceSchema.parse(expected);
  if (reference && 'version' in reference) {
    if (!(prepared instanceof PreparedOpenCodeConfigurationSource)) changed();
    if (!expected || !('version' in expected)) changed();
    return readPreparedConfiguration.call(prepared, raw, expected, ownerCurrent, scope, inspectCaptured);
  }
  if (reference !== undefined) changed();
  return captureOriginalConfiguration(raw, undefined, ownerCurrent, scope, inspectCaptured).captured;
}

/** Selected read-only preparation; the caller's existing operation retains all actual settlement. */
export async function prepareOpenCodeConfigurationSource(raw: Input,
  expected: OpenCodeConfigurationReference | undefined, ownerCurrent: () => boolean,
  assertPreparing: () => void, scope: 'global' | 'project' = expected?.scope ?? 'project'
): Promise<CapturedOpenCodeConfigurationSource> {
  const reference = expected === undefined ? undefined : openCodeConfigurationReferenceSchema.parse(expected);
  checkVoid(assertPreparing);
  let prepared: PreparedOpenCodeConfigurationSource | undefined;
  if (reference && 'version' in reference) {
    if (!expected || !('version' in expected)) changed();
    prepared = await PreparedOpenCodeConfigurationSource.retained(raw, expected, ownerCurrent, assertPreparing);
  }
  checkVoid(assertPreparing);
  return captureOpenCodeConfigurationSource(raw, expected, ownerCurrent, scope, undefined, prepared);
}
