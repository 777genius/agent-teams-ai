import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { parse as parseJsonc } from 'jsonc-parser';

import { baseUrl as admittedBaseUrl, OPENCODE_LOCAL_PROVIDER_SDK } from './localProviderEndpoint.js';

import type { ParseError } from 'jsonc-parser';

/**
 * Native OpenCode runs with OPENCODE_DISABLE_PROJECT_CONFIG, so a provider defined only in the
 * workspace opencode.json (a local llama.cpp/Ollama server) would be invisible to the probe, the
 * catalog and the launched member. This module is the single owner that admits such definitions:
 * only `provider.<id>` with an allow-listed public shape. Plugins, agents, commands, MCP,
 * instructions, permissions and every secret-bearing field never leave the file.
 */
const PROJECT_CONFIG_NAMES = ['opencode.json', 'opencode.jsonc'] as const;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_PROVIDERS = 32;
const MAX_MODELS = 256;
const PROVIDER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,255}$/u;
/** The free built-in provider is owned by the Host profile and is never redefined by a project. */
const RESERVED_PROVIDER_IDS = new Set(['opencode']);

type Json = Record<string, unknown>;
export interface ProjectOpenCodeProviderDefinition {
  npm: string;
  name?: string;
  options: { baseURL: string };
  models: Record<string, { name?: string; id?: string; limit?: { context?: number; output?: number } }>;
}

export class ProjectOpenCodeProvidersError extends Error {
  constructor() {
    super('Invalid project OpenCode provider configuration');
  }
}
function invalid(): never {
  throw new ProjectOpenCodeProvidersError();
}
const isRecord = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) invalid();
  return value;
};
const count = (value: unknown): number | undefined => {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 0) invalid();
  return value as number;
};

/** Regular file directly in the captured workspace; links are refused instead of followed. */
function readContained(workspace: string, name: string): string | null {
  const path = join(workspace, name);
  let entry;
  try {
    entry = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (entry.isSymbolicLink() || !entry.isFile() || entry.size > MAX_FILE_BYTES) invalid();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== entry.dev || opened.ino !== entry.ino || opened.size > MAX_FILE_BYTES)
      invalid();
    const buffer = Buffer.alloc(opened.size + 1);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    if (read > MAX_FILE_BYTES || read !== opened.size) invalid();
    return buffer.subarray(0, read).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function definition(raw: unknown): ProjectOpenCodeProviderDefinition | undefined {
  if (!isRecord(raw)) invalid();
  // Only an exact allow-listed SDK with its own admitted endpoint qualifies; the provider is skipped
  // as a whole otherwise, so nothing of it reaches the native package loader.
  if (raw.npm !== OPENCODE_LOCAL_PROVIDER_SDK || !isRecord(raw.options)) return undefined;
  const npm = OPENCODE_LOCAL_PROVIDER_SDK;
  const baseURL = raw.options.baseURL;
  if (typeof baseURL !== 'string' || baseURL !== baseURL.trim() || !admittedBaseUrl(baseURL)) return undefined;
  const name = text(raw.name, 256);
  if (!isRecord(raw.models)) invalid();
  const entries = Object.entries(raw.models);
  if (!entries.length || entries.length > MAX_MODELS) invalid();
  const models: ProjectOpenCodeProviderDefinition['models'] = {};
  for (const [id, model] of entries) {
    if (!MODEL_ID.test(id) || !isRecord(model)) invalid();
    const limit = model.limit === undefined ? undefined : isRecord(model.limit) ? model.limit : invalid();
    const context = count(limit?.context), output = count(limit?.output);
    const modelName = text(model.name, 256), nativeId = text(model.id, 256);
    models[id] = {
      ...(modelName === undefined ? {} : { name: modelName }),
      ...(nativeId === undefined ? {} : { id: nativeId }),
      ...(limit ? { limit: { ...(context === undefined ? {} : { context }),
        ...(output === undefined ? {} : { output }) } } : {}),
    };
  }
  return { npm, ...(name === undefined ? {} : { name }), options: { baseURL }, models };
}

/** Provider ids with a stored credential keep their global definition; a project cannot redirect them. */
function credentialProviderIds(environment: Readonly<Record<string, string>>): Set<string> {
  const dataHome = environment.XDG_DATA_HOME;
  if (!dataHome || !isAbsolute(dataHome)) invalid();
  let raw: string;
  try {
    raw = readFileSync(join(dataHome, 'opencode', 'auth.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    invalid();
  }
  if (!isRecord(value)) invalid();
  return new Set(Object.keys(value));
}

/** Native providers read keys such as LLAMA_CPP_API_KEY from the environment by provider id. */
function hasEnvironmentCredential(environment: Readonly<Record<string, string>>, id: string): boolean {
  const prefix = id.toUpperCase().replace(/[^A-Z0-9]/gu, '_') + '_';
  return Object.keys(environment).some((key) => key.toUpperCase().startsWith(prefix));
}

/** Public provider definitions of the captured workspace, keyed by provider id. */
export function readProjectOpenCodeProviders(input: {
  cwd: string;
  environment: Readonly<Record<string, string>>;
  /** Providers the Host profile already defines; they always win. */
  defined: ReadonlySet<string>;
}): Record<string, ProjectOpenCodeProviderDefinition> {
  const { cwd } = input;
  if (!isAbsolute(cwd) || realpathSync(cwd) !== cwd || !lstatSync(cwd).isDirectory()) invalid();
  const found = PROJECT_CONFIG_NAMES.map((name) => readContained(cwd, name)).filter(
    (value): value is string => value !== null
  );
  if (!found.length) return {};
  // Two project files make the selected source ambiguous; the readiness origin refuses it too.
  if (found.length > 1) invalid();
  const errors: ParseError[] = [];
  const config: unknown = parseJsonc(found[0]!, errors, { allowTrailingComma: true });
  if (errors.length || !isRecord(config)) invalid();
  if (config.provider === undefined) return {};
  if (!isRecord(config.provider)) invalid();
  const entries = Object.entries(config.provider);
  if (entries.length > MAX_PROVIDERS) invalid();
  const credentials = credentialProviderIds(input.environment);
  const providers: Record<string, ProjectOpenCodeProviderDefinition> = {};
  for (const [id, raw] of entries) {
    if (!PROVIDER_ID.test(id)) invalid();
    // Only new custom ids: a project never shares an id (and so a credential) with another source.
    if (
      RESERVED_PROVIDER_IDS.has(id) ||
      input.defined.has(id) ||
      credentials.has(id) ||
      hasEnvironmentCredential(input.environment, id)
    )
      continue;
    const admitted = definition(raw);
    if (admitted) providers[id] = admitted;
  }
  return providers;
}

/** The one merge used by every V1 native server of this workspace (probe, catalog and member). */
export function withProjectOpenCodeProviders(
  config: Json,
  profile: { cwd: string; environment: Readonly<Record<string, string>> }
): Json {
  const existing = config.provider === undefined ? {} : isRecord(config.provider) ? config.provider : invalid();
  const project = readProjectOpenCodeProviders({
    cwd: profile.cwd,
    environment: profile.environment,
    defined: new Set(Object.keys(existing)),
  });
  if (!Object.keys(project).length) return config;
  return { ...config, provider: { ...project, ...existing } };
}
