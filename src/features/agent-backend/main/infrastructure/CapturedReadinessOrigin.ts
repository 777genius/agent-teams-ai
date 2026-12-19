import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse as parsePath, resolve, sep } from 'node:path';

import {
  LAUNCH_CAPTURE_BUDGET_MS,
  READINESS_EPOCH_MAX_MS,
} from '@agent-teams/legacy-agent-host/management/readiness-epoch';
import { deriveSecretFingerprint } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';
import {
  createOpenCodeGlobalConfigEnvironmentResolver,
  isPrivateNetworkRuntimeLocalProviderUrl,
  JsonLocalProviderPrivateNetworkApprovalStore,
  LocalProviderOperationError,
  normalizeRuntimeLocalProviderTarget,
  OPENCODE_GLOBAL_CONFIG_FILENAMES,
  OPENCODE_PROJECT_CONFIG_CANDIDATES,
  readOpenCodeConfigTarget,
  resolveConfiguredProviderPreset,
} from '@features/runtime-provider-management/main/readiness';
import { parseOpenCodeQualifiedModelRef } from '@shared/utils/opencodeModelRef';
import { getNodeValue, parseTree } from 'jsonc-parser';

import { assertBackendRequestGuard, BackendRoutingError } from '../application/backendBinding';

import type { BackendLaunchConfigurationView } from '../../contracts/launch';
import type {
  BackendOwnerBinding,
  BackendOwnerRef,
  BackendScope,
} from '../application/backendBinding';
import type { BackendOwnerRouter, BoundBackendCommand } from '../application/BackendOwnerRouter';
import type {
  LocalModelReadinessOrigin,
  LocalModelReadinessPreparation,
  ReadinessSourceReference,
} from '@agent-teams/legacy-agent-host/team-host';
import type { CreateTeamLaunchPreparationInput } from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';
import type { Node as JsoncNode, ParseError } from 'jsonc-parser';

type Row = Record<string, unknown>;
type Scope = LocalModelReadinessOrigin['workspaces'][number]['project'];
type View = Pick<BackendLaunchConfigurationView, 'members'> & {
  launch: Pick<BackendLaunchConfigurationView['launch'], 'launchId' | 'rosterRevision'> &
    Partial<Pick<BackendLaunchConfigurationView['launch'], 'members' | 'admission'>>;
};
/** Main-only invocation context. It is never parsed from a renderer request or persisted as a clock. */
export interface LocalModelReadinessContext {
  remainingMs(): number;
  view?: View;
}
const object = (value: unknown): value is Row =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const held = (): never => {
  throw new BackendRoutingError('hold');
};
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export function readinessOriginDigest(value: unknown): string {
  const canonical = (entry: unknown): unknown =>
    Array.isArray(entry)
      ? entry.map(canonical)
      : object(entry)
        ? Object.fromEntries(
            Object.entries(entry)
              .filter(([, item]) => item !== undefined)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, item]) => [key, canonical(item)])
          )
        : entry;
  return sha(JSON.stringify(canonical(value)));
}
export function readinessRemaining(
  context: LocalModelReadinessContext,
  outcome: 'not-dispatched' | 'unknown' = 'not-dispatched'
): number {
  const value = Math.floor(context.remainingMs());
  if (!Number.isSafeInteger(value) || value <= 0 || value > READINESS_EPOCH_MAX_MS)
    throw new BackendRoutingError('hold', outcome);
  return value;
}

/** Original selected client budget; reading another phase never restarts this clock. */
export function captureRequestReadinessBudget(
  requestTimeoutMs: number | undefined
): LocalModelReadinessContext {
  if (!Number.isSafeInteger(requestTimeoutMs) || !requestTimeoutMs || requestTimeoutMs <= 0)
    return held();
  const admitted = performance.now(),
    duration = Math.min(LAUNCH_CAPTURE_BUDGET_MS, requestTimeoutMs);
  return { remainingMs: () => duration - (performance.now() - admitted) };
}

export interface ReadinessDefinition {
  owner: BackendOwnerRef;
  contextId: string;
  scope: BackendScope;
}

export interface CapturedReadinessOrigin {
  readonly origin: LocalModelReadinessOrigin;
  readonly budget: LocalModelReadinessContext;
}
export function createReadinessPreparation(
  origin: LocalModelReadinessOrigin,
  budget: LocalModelReadinessContext
): CapturedReadinessOrigin {
  return { origin: structuredClone(origin), budget };
}

/** After Host capture is durable, deadline exhaustion is an unknown dispatched outcome. */
export function preserveCapturedDispatchBudget(
  budget: LocalModelReadinessContext
): LocalModelReadinessContext {
  return {
    remainingMs: () => {
      try {
        return readinessRemaining(budget, 'unknown');
      } catch (error) {
        if (error instanceof BackendRoutingError && error.outcome === 'not-dispatched')
          throw new BackendRoutingError('hold', 'unknown');
        throw error;
      }
    },
    ...(budget.view ? { view: structuredClone(budget.view) } : {}),
  };
}
export function readinessPreparationWire(
  value: CapturedReadinessOrigin
): LocalModelReadinessPreparation {
  return { origin: value.origin, remainingMs: readinessRemaining(value.budget) };
}

export function currentReadiness(
  router: BackendOwnerRouter,
  definition: ReadinessDefinition,
  guard: BoundBackendCommand['guard'],
  budget: LocalModelReadinessContext
) {
  const owner = router.ownerBinding(definition.owner),
    fingerprint = readinessOriginDigest(owner);
  const current = () => {
    assertBackendRequestGuard(guard);
    if (readinessOriginDigest(router.ownerBinding(definition.owner)) !== fingerprint) return held();
    readinessRemaining(budget);
  };
  current();
  return { owner, current };
}

/** Finite original-path read; original bytes remain private until their guarded KDF completes. */
async function observeReadinessSource(
  filePath: string,
  root: string,
  maximum: number,
  current: () => void
): Promise<{ identity: Record<string, unknown>; bytes: Buffer | null; raw: string | null }> {
  if (
    !isAbsolute(filePath) ||
    resolve(filePath) !== filePath ||
    !isAbsolute(root) ||
    resolve(root) !== root ||
    (filePath !== root && !filePath.startsWith(root.endsWith(sep) ? root : root + sep)) ||
    /[\0\r\n]/u.test(filePath + root) ||
    maximum < 1 ||
    maximum > 1024 * 1024
  )
    return held();
  const wait = async <T>(work: () => Promise<T>): Promise<T> => {
    current();
    const value = await work();
    current();
    return value;
  };
  const locate = async () => {
    current();
    const directories: unknown[] = [];
    let directory = parsePath(filePath).root;
    for (const part of [
      '',
      ...dirname(filePath).slice(directory.length).split(sep).filter(Boolean),
    ]) {
      if (part) directory = join(directory, part);
      let stat;
      try {
        stat = await wait(() => fs.lstat(directory));
      } catch (error) {
        current();
        if (object(error) && error.code === 'ENOENT')
          return { identity: { directories, missing: directory }, file: undefined };
        throw error;
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) return held();
      directories.push([directory, stat.dev, stat.ino, stat.mode, stat.uid]);
    }
    let file;
    try {
      file = await wait(() => fs.lstat(filePath));
    } catch (error) {
      current();
      if (object(error) && error.code === 'ENOENT')
        return { identity: { directories, missing: filePath }, file: undefined };
      throw error;
    }
    if (!file.isFile() || file.isSymbolicLink() || file.nlink < 1 || file.size > maximum)
      return held();
    return {
      identity: {
        directories,
        file: [
          file.dev,
          file.ino,
          file.mode,
          file.uid,
          file.size,
          file.mtimeMs,
          file.ctimeMs,
          file.nlink,
        ],
      },
      file,
    };
  };
  const before = await locate();
  let descriptor: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    if (!before.file) {
      if (
        readinessOriginDigest((await locate()).identity) !== readinessOriginDigest(before.identity)
      )
        return held();
      return { identity: before.identity, bytes: null, raw: null };
    }
    // Retain the acquired handle before the closing currentness check can throw.
    current();
    descriptor = await fs.open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    current();
    const originalDescriptor = descriptor;
    const first = await wait(() => originalDescriptor.stat());
    if (
      !first.isFile() ||
      first.dev !== before.file.dev ||
      first.ino !== before.file.ino ||
      first.size > maximum ||
      first.nlink < 1
    )
      return held();
    const bytes = Buffer.alloc(maximum + 1);
    let length = 0;
    while (length < bytes.length) {
      const result = await wait(() =>
        originalDescriptor.read(bytes, length, bytes.length - length, length)
      );
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    if (length > maximum || length !== first.size) return held();
    const after = await wait(() => originalDescriptor.stat()),
      named = await locate();
    if (
      after.dev !== first.dev ||
      after.ino !== first.ino ||
      after.size !== first.size ||
      after.mtimeMs !== first.mtimeMs ||
      after.ctimeMs !== first.ctimeMs ||
      after.nlink !== first.nlink ||
      readinessOriginDigest(named.identity) !== readinessOriginDigest(before.identity)
    )
      return held();
    const body = bytes.subarray(0, length);
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(body);
    current();
    return { identity: before.identity, bytes: body, raw };
  } finally {
    if (descriptor) {
      await descriptor.close();
      current();
    }
  }
}

/** One invocation-owned source. Duplicate and closing reads compare bytes without new crypto. */
export async function captureReadinessSource(
  filePath: string,
  root: string,
  maximum: number,
  current: () => void
): Promise<{
  source: ReadinessSourceReference;
  raw: string | null;
  assertCurrent(): Promise<void>;
}> {
  const original = await observeReadinessSource(filePath, root, maximum, current);
  let lost = false;
  const checkCurrent = () => {
    if (lost) return held();
    current();
    if (lost) return held();
  };
  const assertCurrent = async () => {
    try {
      checkCurrent();
      const next = await observeReadinessSource(filePath, root, maximum, checkCurrent);
      if (
        readinessOriginDigest(next.identity) !== readinessOriginDigest(original.identity) ||
        (original.bytes === null
          ? next.bytes !== null
          : next.bytes === null || !original.bytes.equals(next.bytes))
      )
        return held();
      checkCurrent();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  current();
  let source: ReadinessSourceReference;
  if (original.bytes === null) {
    source = {
      path: filePath,
      root,
      present: false,
      digest: readinessOriginDigest({ path: filePath, root, ...original.identity }),
    };
  } else {
    const proof = await deriveSecretFingerprint({
      domain: 'agent-teams/readiness-source/v2',
      path: filePath,
      root,
      ...original.identity,
      bytes: original.bytes.toString('base64'),
    });
    current();
    source = {
      path: filePath,
      root,
      present: true,
      digest: proof.fingerprint,
      fingerprintKdf: Object.freeze({ ...proof.fingerprintKdf }),
    };
  }
  await assertCurrent();
  return Object.freeze({ source: Object.freeze(source), raw: original.raw, assertCurrent });
}

function providers(raw: string | null): { invalid: boolean; providers: Scope['providers'] } {
  if (raw === null || !raw.trim()) return { invalid: false, providers: [] };
  const errors: ParseError[] = [];
  const tree = parseTree(raw, errors, { allowTrailingComma: true, disallowComments: false });
  const valid = (node: JsoncNode, depth: number): boolean => {
    if (depth > 64 || (node.type === 'number' && !Number.isFinite(node.value))) return false;
    if (node.type === 'object') {
      const names = node.children?.map((row) => row.children?.[0]?.value as unknown) ?? [];
      if (new Set(names).size !== names.length) return false;
    }
    return (node.children ?? []).every((child) => valid(child, depth + 1));
  };
  if (tree?.type !== 'object' || errors.length || !valid(tree, 0))
    return { invalid: true, providers: [] };
  const data: unknown = getNodeValue(tree);
  if (!object(data) || (data.provider !== undefined && !object(data.provider)))
    return { invalid: true, providers: [] };
  const rows: Scope['providers'] = [];
  for (const [id, value] of Object.entries(object(data.provider) ? data.provider : {})) {
    if (
      !object(value) ||
      value.npm !== '@ai-sdk/openai-compatible' ||
      !object(value.options) ||
      typeof value.options.baseURL !== 'string' ||
      !value.options.baseURL
    )
      continue;
    try {
      const target = normalizeRuntimeLocalProviderTarget({
        presetId: 'custom',
        providerId: id,
        baseUrl: value.options.baseURL,
        allowPrivateNetwork: true,
      });
      const preset = resolveConfiguredProviderPreset(id, target.baseUrl);
      if (preset)
        rows.push({
          providerId: target.providerId,
          baseUrl: target.baseUrl,
          // Branded cloud endpoints use the existing custom compatible-provider policy.
          preset: preset.id === 'opendesign-go' ? 'custom' : preset.id,
          hasConfiguredApiKey:
            typeof value.options.apiKey === 'string' && Boolean(value.options.apiKey),
        });
    } catch {
      /* The original connector excludes a declaration that it cannot normalize. */
    }
  }
  if (rows.length > 256) return held();
  return { invalid: false, providers: rows };
}

export async function captureLocalModelReadinessOrigin(options: {
  kind: 'create' | 'team';
  owner: BackendOwnerBinding;
  contextId: string;
  commandId: string;
  selection: unknown;
  workspaces: readonly string[];
  current(): void;
  budget: LocalModelReadinessContext;
  /** Private Host-issued selection commitment for one original project-definition child continuation. */
  projectDefinitionSelectionDigest?: string;
  targets: readonly { workspace: string; providerId: string | null }[];
  home?: string;
  environment?: NodeJS.ProcessEnv;
  readApprovals?: ReturnType<JsonLocalProviderPrivateNetworkApprovalStore['capture']>;
}): Promise<LocalModelReadinessOrigin> {
  const homeInput = resolve(options.home ?? homedir());
  const environment = {
    ...(options.environment ?? createOpenCodeGlobalConfigEnvironmentResolver(undefined)()),
  };
  const readApprovals =
    options.readApprovals ?? new JsonLocalProviderPrivateNetworkApprovalStore().capture();
  const identity = {
    schemaVersion: 1 as const,
    kind: options.kind,
    ownerDigest: readinessOriginDigest(options.owner),
    contextId: options.contextId,
    commandId: options.commandId,
    selectionDigest:
      options.projectDefinitionSelectionDigest ?? readinessOriginDigest(options.selection),
  };
  if (
    options.projectDefinitionSelectionDigest !== undefined &&
    !/^[a-f0-9]{64}$/.test(options.projectDefinitionSelectionDigest)
  )
    return held();
  const requested = [...new Set(options.workspaces)];
  const targets = options.targets.map((row) => ({ ...row }));
  if (
    !requested.length ||
    requested.length > 256 ||
    requested.some((path) => !isAbsolute(path) || /[\0\r\n]/u.test(path)) ||
    !targets.length ||
    targets.length > 256 ||
    targets.some((row) => !requested.includes(row.workspace)) ||
    requested.some((path) => !targets.some((row) => row.workspace === path))
  )
    return held();
  const targetsKnown = targets.every(
    (row) => row.providerId !== null && /^[a-z0-9][a-z0-9._-]{0,63}$/u.test(row.providerId)
  );
  let invalidated = false;
  const current = () => {
    if (invalidated) return held();
    try {
      options.current();
      readinessRemaining(options.budget);
    } catch (error) {
      invalidated = true;
      throw error;
    }
  };
  const sourceCaptures = new Map<
    string,
    { root: string; maximum: number; captured: ReturnType<typeof captureReadinessSource> }
  >();
  const read = async (path: string, root: string, maximum = 1024 * 1024) => {
    current();
    const previous = sourceCaptures.get(path);
    if (previous && (previous.root !== root || previous.maximum !== maximum)) return held();
    const captured = previous?.captured ?? captureReadinessSource(path, root, maximum, current);
    if (!previous) sourceCaptures.set(path, { root, maximum, captured });
    const value = await captured;
    current();
    if (previous) await value.assertCurrent();
    current();
    return value;
  };
  current();
  let globalHome: string | undefined;
  const scope = async (kind: 'global' | 'project', workspace: string): Promise<Scope> => {
    current();
    let root = workspace;
    if (kind === 'global') {
      globalHome ??= await fs.realpath(homeInput);
      root = globalHome;
    }
    current();
    const captured = new Map<string, Awaited<ReturnType<typeof read>>>();
    let selected: Awaited<ReturnType<typeof readOpenCodeConfigTarget>> | undefined;
    let selectorFailure: 'config-conflict' | 'config-invalid' | 'project-required' | undefined;
    try {
      selected = await readOpenCodeConfigTarget({
        scope: kind,
        projectPath: workspace,
        homePath: kind === 'global' ? root : homeInput,
        getEnvironment: () => environment,
        captureRead: {
          current,
          read: async (path) => {
            const value = await read(path, root);
            if (value.raw === null) return held();
            captured.set(path, value);
            return value.raw;
          },
        },
      });
    } catch (error) {
      current();
      if (
        !(error instanceof LocalProviderOperationError) ||
        !['config-conflict', 'config-invalid', 'project-required'].includes(error.code)
      )
        throw error;
      selectorFailure = error.code as typeof selectorFailure;
    }
    current();
    const paths =
      kind === 'global'
        ? OPENCODE_GLOBAL_CONFIG_FILENAMES.map((name) => join(root, '.config', 'opencode', name))
        : OPENCODE_PROJECT_CONFIG_CANDIDATES.map((name) => join(workspace, name));
    const sources: ReadinessSourceReference[] = [];
    for (const path of paths) {
      const next = await read(path, root);
      const original = captured.get(path);
      if (original && readinessOriginDigest(original.source) !== readinessOriginDigest(next.source))
        return held();
      captured.set(path, next);
      sources.push(next.source);
    }
    if (selectorFailure)
      return { selectedPath: null, selectorFailure, invalid: true, providers: [], sources };
    if (!selected) return held();
    const existing = sources.filter((source) => source.present);
    if (
      existing.length > 1 ||
      (selected.raw === null
        ? existing.length !== 0
        : existing.length !== 1 || existing[0]?.path !== selected.configPath)
    )
      return held();
    const original = captured.get(selected.configPath);
    if (selected.raw !== null && original?.raw !== selected.raw) return held();
    return { selectedPath: selected.configPath, sources, ...providers(selected.raw) };
  };
  const workspaces: LocalModelReadinessOrigin['workspaces'] = [];
  let global: Scope | undefined;
  for (const original of requested) {
    current();
    const workspace = await fs.realpath(original);
    current();
    if (workspace !== original) return held();
    const project = await scope('project', workspace);
    let selectedGlobal: LocalModelReadinessOrigin['workspaces'][number]['global'];
    if (
      targetsKnown &&
      !project.invalid &&
      targets
        .filter((row) => row.workspace === workspace)
        .every((target) => project.providers.some((row) => row.providerId === target.providerId))
    ) {
      selectedGlobal = { notConsulted: 'project-precedence' };
    } else {
      global ??= await scope('global', workspace);
      selectedGlobal = global;
    }
    workspaces.push({ path: workspace, project, global: selectedGlobal });
  }
  if (
    workspaces.reduce(
      (count, row) =>
        count +
        row.project.providers.length +
        ('notConsulted' in row.global ? 0 : row.global.providers.length),
      0
    ) > 256
  )
    return held();
  const policies = targetsKnown
    ? targets.flatMap((target) => {
        const workspace = workspaces.find((row) => row.path === target.workspace)!;
        const project = workspace.project;
        const selected =
          !project.invalid && project.providers.some((row) => row.providerId === target.providerId)
            ? project
            : 'notConsulted' in workspace.global
              ? undefined
              : workspace.global;
        const provider = selected?.providers.find((row) => row.providerId === target.providerId);
        return selected?.selectedPath && provider
          ? [{ configPath: selected.selectedPath, provider }]
          : [];
      })
    : workspaces.flatMap((row) =>
        [row.project, ...('notConsulted' in row.global ? [] : [row.global])].flatMap((selected) => {
          const configPath = selected.selectedPath;
          return configPath === null
            ? []
            : selected.providers.map((provider) => ({ configPath, provider }));
        })
      );
  const tuples = policies
    .filter((row) => isPrivateNetworkRuntimeLocalProviderUrl(row.provider.baseUrl))
    .map(({ configPath, provider }) => ({
      configPath,
      providerId: provider.providerId,
      baseUrl: provider.baseUrl,
    }));
  const approval: LocalModelReadinessOrigin['approval'] =
    targetsKnown && !tuples.length
      ? { notConsulted: 'no-private-target' }
      : await readApprovals(tuples, async (path, maximum) =>
          read(resolve(path), dirname(resolve(path)), maximum)
        );
  current();
  const result: LocalModelReadinessOrigin = { ...identity, workspaces, approval };
  if (Buffer.byteLength(JSON.stringify(result)) > 256 * 1024) return held();
  const approvalSource = 'notConsulted' in approval ? undefined : approval.source;
  for (const source of [
    ...new Map(
      workspaces
        .flatMap((row) => [
          ...row.project.sources,
          ...('notConsulted' in row.global ? [] : row.global.sources),
        ])
        .map((source) => [source.path, source])
    ).values(),
    ...(approvalSource ? [approvalSource] : []),
  ]) {
    const actual = await read(
      source.path,
      source.root,
      source.path === approvalSource?.path ? 131072 : 1024 * 1024
    );
    if (readinessOriginDigest(actual.source) !== readinessOriginDigest(source)) return held();
  }
  current();
  return result;
}

export function captureReadinessInputs() {
  return {
    home: homedir(),
    environment: { ...createOpenCodeGlobalConfigEnvironmentResolver(undefined)() },
    readApprovals: new JsonLocalProviderPrivateNetworkApprovalStore().capture(),
  };
}

/** One original Create publisher. Its promise and source references survive same-intent polling. */
export function capturedCreateReadiness(
  router: BackendOwnerRouter,
  reference: BackendOwnerRef,
  guard: () => void
) {
  const owner = router.ownerBinding(reference),
    fingerprint = readinessOriginDigest(owner);
  const inputs = captureReadinessInputs();
  const current = () => {
    guard();
    if (readinessOriginDigest(router.ownerBinding(reference)) !== fingerprint) return held();
  };
  let original: { digest: string; promise: Promise<LocalModelReadinessOrigin> } | undefined;
  return async (input: CreateTeamLaunchPreparationInput, budget: LocalModelReadinessContext) => {
    const selection = structuredClone(input),
      fingerprint = readinessOriginDigest(selection);
    current();
    readinessRemaining(budget);
    if (original && original.digest !== fingerprint) return held();
    if (!original) {
      const settings = [
        selection.draft.savedSettings,
        ...selection.draft.members.map((row) => ({
          ...selection.draft.savedSettings,
          ...row.memberSettings,
        })),
      ].filter((row) => row.providerId === 'opencode');
      original = {
        digest: fingerprint,
        promise: captureLocalModelReadinessOrigin({
          kind: 'create',
          owner,
          contextId: selection.draft.contextId,
          commandId: selection.preparationId,
          ...inputs,
          selection,
          workspaces: settings.map((row) => row.cwd),
          targets: settings.map((row) => ({
            workspace: row.cwd,
            providerId: parseOpenCodeQualifiedModelRef(row.model)?.sourceId ?? null,
          })),
          current,
          budget,
        }),
      };
    }
    const origin = await original.promise;
    current();
    readinessRemaining(budget);
    return origin;
  };
}
