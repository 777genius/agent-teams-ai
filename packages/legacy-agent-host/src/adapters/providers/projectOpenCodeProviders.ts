import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { parse as parseJsonc } from 'jsonc-parser';

import { baseUrl as admittedBaseUrl, network, OPENCODE_LOCAL_PROVIDER_SDK } from './localProviderEndpoint.js';
import { nonProjectOpenCodeProviderIds } from './OpenCodeConfigurationSource.js';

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
/** Custom ids only: lowercase, no substitution or path characters. */
const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/u;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,255}$/u;
/**
 * Ids a project may never define: the Host-owned free provider and the OpenCode catalog (models.dev)
 * providers that carry their own credential routes. The Host has no complete catalog snapshot, so this
 * list is explicit; the decisive guard against credential reuse is that an id with a stored credential
 * or an environment variable for that id is refused as well, and the Host starts OpenCode with an
 * allow-listed environment without provider keys.
 */
export const RESERVED_PROVIDER_IDS: ReadonlySet<string> = new Set([
  'opencode', 'opencode-go', 'anthropic', 'openai', 'azure', 'azure-cognitive-services', 'google',
  'google-vertex', 'google-vertex-anthropic', 'amazon-bedrock', 'github-copilot', 'github-models',
  'openrouter', 'groq', 'mistral', 'deepseek', 'xai', 'cohere', 'perplexity', 'togetherai',
  'fireworks-ai', 'deepinfra', 'cerebras', 'vercel', 'huggingface', 'nvidia', 'moonshotai',
  'moonshotai-cn', 'kimi-for-coding', 'zai', 'zai-coding-plan', 'zhipuai', 'zhipuai-coding-plan',
  'alibaba', 'alibaba-cn', 'minimax', 'minimax-cn', 'baseten', 'cloudflare-workers-ai',
  'cloudflare-ai-gateway', 'gitlab', 'inception', 'llama', 'morph', 'requesty', 'scaleway',
  'upstage', 'venice', 'v0', 'chutes', 'synthetic', 'wandb', 'lmstudio-cloud', 'ollama-cloud',
  'sap-ai-core', 'submodel', 'inference', 'modelscope', 'nebius', 'novita-ai', 'ovhcloud',
  'poe', 'qwen', 'siliconflow', 'siliconflow-cn', 'aihubmix', 'cortecs', 'fastrouter',
  'github-copilot-enterprise', 'helicone', 'iflowcn', 'lucidquery', 'zenmux', 'xiaomi',
  'supergrok', 'cursor', 'cursor-acp', 'kiro',
]);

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
/**
 * OpenCode expands `{env:...}` and `{file:...}` in every config string, OPENCODE_CONFIG_CONTENT included,
 * so such text (plain or percent-encoded), `$` and control characters would turn a public field into a
 * secret read. Any of them anywhere refuses the provider as a whole.
 */
const substitution = /[{}$]|%7[bd]|%24/iu;
const literal = (value: string): boolean =>
  !substitution.test(value) &&
  ![...value].some((character) => character.charCodeAt(0) < 0x20 || character.charCodeAt(0) === 0x7f);
/** A non-project layer whose providers this module cannot enumerate. */
class UnisolatedLayer extends Error {}
/** A provider entry this module cannot admit; it is skipped, never fatal for the workspace. */
class Skip extends Error {}
function skip(): never {
  throw new Skip();
}
const text = (value: unknown, max: number): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > max || !literal(value)) skip();
  return value;
};
const count = (value: unknown): number | undefined => {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 0) skip();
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


/**
 * A project definition reaches only loopback or a public host. Private, link-local (cloud metadata),
 * `.local`, shared-address and single-label intranet hosts need the readiness private-network approval,
 * which a project file must not bypass, even over https.
 */
function publicOrLoopback(hostname: string): boolean {
  const host = network(hostname);
  if (host.loopback) return true;
  if (host.privateNetwork || host.unusable) return false;
  const name = hostname.toLowerCase().replace(/^\[|\]$/gu, '');
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/u.exec(name);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    return a !== 0 && !(a === 100 && b >= 64 && b <= 127);
  }
  return name.includes(':') || name.includes('.');
}
function admittedDefinition(raw: unknown): ProjectOpenCodeProviderDefinition {
  // Only an exact allow-listed SDK with its own admitted endpoint qualifies; the provider is skipped
  // as a whole otherwise, so nothing of it reaches the native package loader.
  if (!isRecord(raw) || raw.npm !== OPENCODE_LOCAL_PROVIDER_SDK || !isRecord(raw.options)) skip();
  const rawBaseURL = raw.options.baseURL;
  if (typeof rawBaseURL !== 'string' || !literal(rawBaseURL)) skip();
  // The canonical form is written, never the raw text. Plain http only to loopback.
  const admitted = admittedBaseUrl(rawBaseURL, { loopbackHttpOnly: true });
  if (!admitted || !publicOrLoopback(admitted.hostname)) skip();
  const baseURL = admitted.toString();
  if (!literal(baseURL)) skip();
  const name = text(raw.name, 256);
  if (!isRecord(raw.models)) skip();
  const entries = Object.entries(raw.models);
  if (!entries.length || entries.length > MAX_MODELS) skip();
  const models: ProjectOpenCodeProviderDefinition['models'] = {};
  for (const [id, model] of entries) {
    if (!MODEL_ID.test(id) || !literal(id) || !isRecord(model)) skip();
    const limit = model.limit === undefined ? undefined : isRecord(model.limit) ? model.limit : skip();
    const context = count(limit?.context), output = count(limit?.output);
    const modelName = text(model.name, 256), nativeId = text(model.id, 256);
    models[id] = {
      ...(modelName === undefined ? {} : { name: modelName }),
      ...(nativeId === undefined ? {} : { id: nativeId }),
      ...(limit ? { limit: { ...(context === undefined ? {} : { context }),
        ...(output === undefined ? {} : { output }) } } : {}),
    };
  }
  return { npm: OPENCODE_LOCAL_PROVIDER_SDK, ...(name === undefined ? {} : { name }), options: { baseURL }, models };
}
function definition(raw: unknown): ProjectOpenCodeProviderDefinition | undefined {
  try {
    return admittedDefinition(raw);
  } catch (error) {
    if (error instanceof Skip) return undefined;
    throw error;
  }
}

/** Provider ids with a stored credential keep their global definition; a project cannot redirect them. */
function credentialProviderIds(environment: Readonly<Record<string, string>>): Set<string> {
  // Credentials that cannot be enumerated admit no project provider; they never fail the workspace.
  const dataHome = environment.XDG_DATA_HOME;
  if (!dataHome || !isAbsolute(dataHome)) throw new UnisolatedLayer();
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(join(dataHome, 'opencode', 'auth.json'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
    throw new UnisolatedLayer();
  }
  if (!isRecord(value)) throw new UnisolatedLayer();
  // A well-known entry makes OpenCode fetch a remote config layer this module cannot see.
  if (Object.values(value).some((entry) => isRecord(entry) && entry.type === 'wellknown'))
    throw new UnisolatedLayer();
  return new Set(Object.keys(value));
}

/**
 * Native providers read keys such as LLAMA_CPP_API_KEY from the environment by provider id. The Host
 * starts OpenCode with an allow-listed environment (pinned by a Desktop test); this second check keeps
 * a project from claiming any id that still has such a variable in the captured launch environment.
 */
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
  if (!isAbsolute(cwd)) invalid();
  let resolved;
  try {
    resolved = realpathSync(cwd);
  } catch (error) {
    // A workspace that does not exist has no project file; the native start reports it on its own.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  if (resolved !== cwd || !lstatSync(cwd).isDirectory()) invalid();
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
  // Every non-project layer OpenCode deep-merges (HOME/XDG files, OPENCODE_CONFIG, inline) keeps its
  // ids: a project override would redirect that layer's endpoint and carry its apiKey. A layer that
  // cannot be read or parsed admits no project provider at all.
  let layered: ReadonlySet<string>;
  try {
    layered = nonProjectOpenCodeProviderIds({ cwd, environment: input.environment });
  } catch {
    return {};
  }
  let credentials: Set<string>;
  try {
    credentials = credentialProviderIds(input.environment);
  } catch (error) {
    if (error instanceof UnisolatedLayer) return {};
    throw error;
  }
  const providers: Record<string, ProjectOpenCodeProviderDefinition> = {};
  for (const [id, raw] of entries) {
    if (!PROVIDER_ID.test(id)) continue;
    // Only new custom ids: a project never shares an id (and so a credential) with another source.
    if (
      RESERVED_PROVIDER_IDS.has(id) ||
      input.defined.has(id) ||
      layered.has(id) ||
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
