import { createHash } from 'node:crypto';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { lstat, open, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import {
  captureExistingHostFingerprintIdentityReader,
  captureWindowsLauncher,
  matchesCapturedWindowsLauncher,
  nativeProcessProfileSchema,
  readCapturedMcpBytes,
  RetainedWindowsCustody,
  verifyStagedBroker,
  windowsBrokerReference,
} from '@agent-teams/legacy-agent-host/owned-process';
import {
  CapturedProfileOriginal,
  captureProfileOriginal,
  decodeDesktopBackendDescriptor,
  hostOwnerSchema,
} from '@agent-teams/legacy-agent-host/owned-process/captured-profile';
import { isCanonicalOpenCodeV1Version } from '@agent-teams/legacy-agent-host/runtime-compatibility';
import {
  PreparedClaudeConnection,
  PreparedRuntimeTransport,
} from '@agent-teams/legacy-agent-host/runtime-sources';
import { createLogger } from '@shared/utils/logger';
import { readStackFunctionNames } from '@shared/utils/stackFunctionNames';

import { timeMainCustodyPort, timeMainPhase } from './capturedHostMainTiming';
import { captureNativePromptSettings } from './CapturedNativePromptOptions';
import { bindMainWindowsRuntimeSources } from './capturedWindowsRuntimeSourceOwners';
import { CapturedWindowsRuntimeSources } from './CapturedWindowsRuntimeSources';
import { captureWindowsSourceAssociation } from './capturedWindowsSourceAssociation';
import {
  captureWindowsEnvironmentRecipe,
  matchesWindowsLaunchEnvironment,
} from './matchesWindowsLaunchEnvironment';
import { captureHostLauncherSource } from './selectedHostProfile';

import type { NativePromptSettingsSelection } from './CapturedNativePromptOptions';
import type {
  SelectedWindowsProcessProfile,
  WindowsSourceLaunchSelection,
} from './CapturedWindowsRuntimeSources';
import type { CapturedDesktopOwnerOriginal } from './loadDesktopBackendDescriptor';
import type { WindowsPolicyPlugin } from './matchesWindowsLaunchEnvironment';
import type { SelectedHostProfile } from './selectedHostProfile';
import type {
  CapturedClaudeConnection,
  CapturedRuntimeTransport,
  ClaudeConnectionReference,
  RuntimeSourceGrant,
} from '@agent-teams/legacy-agent-host/runtime-sources';

function unavailable(): never {
  throw new Error('Captured Main custody unavailable');
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : unavailable();
const assertPhysicalOriginal = CapturedProfileOriginal.prototype.assertCurrent;
/** Process-local budget for refused launcher qualification rows. */
let qualificationObservations = 0;
/** Closed function tokens that locate a refused qualification; other frames never leave Main. */
export const QUALIFICATION_FRAME =
  /(?:^|\.)(prepareLauncherSelection|captureRetainedRuntimeSourceOriginal|originalGrant|selectWindowsSourceOriginal|prepareRetainedRuntimeSourceSelection|applyWindowsEnvironmentSource|captureWindowsLauncher|materialCurrent|preparing|waiter|readFingerprintIdentity|assertLauncherOriginal|assertLauncher|material|assertCurrent|current|parse)$/;
/**
 * A refused qualify-launcher reports the guard that was running, elapsed time, whether its
 * request deadline had passed and the closed function tokens of the original failure stack.
 * The sink never changes the refusal.
 */
function observeQualification(
  stage: string,
  startedAt: number,
  deadline?: number,
  failure?: unknown
): void {
  try {
    if (qualificationObservations++ >= 16) return;
    const now = performance.now();
    const frames: string[] = [];
    for (const name of readStackFunctionNames(failure, 32)) {
      const token = QUALIFICATION_FRAME.exec(name)?.[1];
      if (token && frames.length < 6) frames.push(token);
    }
    createLogger('Host:WindowsAllocation').diagnostic('Windows launcher qualification refusal', {
      stage,
      elapsedMs: Math.round(now - startedAt),
      deadlineExpired:
        typeof deadline === 'number' && Number.isFinite(deadline) ? now >= deadline : null,
      frames,
    });
  } catch {
    // A failed diagnostic sink cannot replace the original unavailable qualification.
  }
}

/** Composition-only opt-in read from the very file/hash passed to the original Host. */
export function readMainWindowsCustodySource(
  profile: SelectedHostProfile,
  retained?: CapturedDesktopOwnerOriginal
) {
  if (process.platform !== 'win32') return;
  const path = profile.env.LEGACY_AGENT_HOST_PROFILE_PATH;
  const sha256 = profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256;
  if (!path || !sha256) return;
  const original =
    retained?.profile ?? captureProfileOriginal({ path, sha256, role: 'host-profile' });
  const assertOriginal = () => {
    assertPhysicalOriginal.call(original);
    if (
      original.selection.path !== path ||
      original.selection.sha256 !== sha256 ||
      original.selection.role !== 'host-profile'
    )
      unavailable();
    if (retained) {
      assertPhysicalOriginal.call(retained.descriptor);
      const descriptor = decodeDesktopBackendDescriptor(retained.descriptor.value);
      const owners = descriptor.owners.filter(
        (owner) =>
          owner.ownerId === retained.owner.ownerId && owner.revision === retained.owner.revision
      );
      if (
        owners.length !== 1 ||
        !isDeepStrictEqual(owners[0], retained.owner) ||
        !isDeepStrictEqual(retained.owner.profile, profile)
      )
        unavailable();
    }
  };
  assertOriginal();
  const source = record(original.value);
  const custody = source.processCustody;
  if (
    !custody ||
    typeof custody !== 'object' ||
    Array.isArray(custody) ||
    record(custody).kind !== 'main-windows-v1'
  )
    return;
  if (Object.keys(custody).length !== 1) unavailable();
  const rawOwner = Object.freeze(hostOwnerSchema.parse(source.owner));
  if (retained && !isDeepStrictEqual(rawOwner, retained.rawOwner)) unavailable();
  const runtime = source.runtime === undefined ? {} : record(source.runtime);
  const selected: SelectedWindowsProcessProfile[] = [];
  for (const [kind, raw] of [
    ['member', runtime.members ?? []],
    ['template', runtime.providerTemplates ?? []],
    ['account-template', runtime.accountTemplates ?? []],
    ['management', source.management ?? []],
  ] as const) {
    if (!Array.isArray(raw) || raw.length > 256) unavailable();
    for (const [index, candidate] of raw.entries()) {
      const member =
        kind === 'account-template' ? record(record(candidate).template) : record(candidate);
      if (
        (member.provider !== 'claude' &&
          member.provider !== 'codex' &&
          member.provider !== 'opencode') ||
        (member.provider === 'opencode' &&
          member.nativeGeneration !== undefined &&
          member.nativeGeneration !== 'v1')
      )
        continue;
      const parsed = nativeProcessProfileSchema.parse(member);
      if (parsed.windowsBroker?.arch !== process.arch) unavailable();
      const association = captureWindowsSourceAssociation(kind, member, index);
      const environmentRecipe = captureWindowsEnvironmentRecipe(kind, member);
      selected.push({
        ...structuredClone(parsed),
        provider: member.provider,
        ...(member.provider === 'opencode' && member.nativeGeneration === 'v1'
          ? { nativeGeneration: 'v1' }
          : {}),
        ...(association ? { association } : {}),
        ...(environmentRecipe ? { environmentRecipe } : {}),
      });
    }
  }
  assertOriginal();
  return { path, sha256, source, selected, rawOwner, assertOriginal };
}

/** One original shipped-artifact projection; custom wrappers use their existing explicit pin. */
function captureDefaultPolicyPlugin(profile: SelectedHostProfile): WindowsPolicyPlugin | undefined {
  try {
    if (
      basename(profile.hostEntry) !== 'cli.js' ||
      basename(dirname(profile.hostEntry)) !== 'dist' ||
      realpathSync(profile.hostEntry) !== profile.hostEntry ||
      !lstatSync(profile.hostEntry).isFile()
    )
      return;
    const path = join(
      dirname(profile.hostEntry),
      'adapters',
      'providers',
      'OpenCodeMcpPolicyPlugin.js'
    );
    const bytes = readCapturedMcpBytes(path, 64 * 1024);
    return bytes
      ? Object.freeze({ path, sha256: createHash('sha256').update(bytes).digest('hex') })
      : undefined;
  } catch {
    return undefined;
  } // Only policy derivation needs this artifact; unrelated families stay available.
}

/** Original Main creates this physical owner once; recovery only re-reads its source. */
export function captureMainWindowsCustody(
  profile: SelectedHostProfile,
  sourceGrants:
    | readonly RuntimeSourceGrant[]
    | ((actualOriginal?: RuntimeSourceGrant) => readonly RuntimeSourceGrant[]) = [],
  retained?: CapturedDesktopOwnerOriginal,
  captureConnection?: (
    projectPath: string | null,
    original: ClaudeConnectionReference
  ) => Promise<CapturedClaudeConnection | undefined>,
  nativePromptSettings: NativePromptSettingsSelection = {},
  captureRuntimeTransport?: () => CapturedRuntimeTransport
): RetainedWindowsCustody | undefined {
  const captured = readMainWindowsCustodySource(profile, retained);
  if (!captured) return;
  const { source, selected, rawOwner } = captured;
  // Same physical check on every call; only its Main time is observed.
  const assertOriginal = timeMainPhase('assert-original', captured.assertOriginal);
  if (captureNativePromptSettings(nativePromptSettings).providers.includes('claude'))
    for (const value of selected)
      if (
        value.provider === 'claude' &&
        value.environmentRecipe &&
        value.environmentRecipe.kind !== 'management'
      )
        value.claudePromptSuggestions = true;
  let identityReader: ReturnType<typeof captureExistingHostFingerprintIdentityReader> | undefined;
  const readFingerprintIdentity = timeMainPhase('read-identity', () => {
    assertOriginal();
    identityReader ??= captureExistingHostFingerprintIdentityReader(
      rawOwner.storageRoot,
      { ownerId: rawOwner.ownerId, profileId: rawOwner.profileId },
      assertOriginal
    );
    return identityReader.readExisting() ?? unavailable();
  });
  const plugin = selected.some((value) => {
    const recipe = value.environmentRecipe;
    return (
      recipe &&
      recipe.kind !== 'management' &&
      recipe.profile.provider === 'opencode' &&
      isCanonicalOpenCodeV1Version(recipe.profile.protocolRevision) &&
      !recipe.profile.mcpPolicyPlugin
    );
  })
    ? captureDefaultPolicyPlugin(profile)
    : undefined;
  const sources =
    typeof sourceGrants === 'function' || sourceGrants.length
      ? new CapturedWindowsRuntimeSources(
          source,
          sourceGrants,
          selected,
          assertOriginal,
          plugin,
          readFingerprintIdentity
        )
      : undefined;
  const sourceBrokers = sources?.versionBrokers() ?? [];
  if (!selected.length && !sourceBrokers.length) unavailable();
  const recipes = selected.map((value) => ({
    profile: value,
    launcher: captureWindowsLauncher(value),
  }));
  const brokers = new Map(
    [...selected.map((value) => value.windowsBroker!), ...sourceBrokers].map((broker) => {
      return [windowsBrokerReference(broker), Object.freeze({ ...broker })] as const;
    })
  );
  const owner = new RetainedWindowsCustody({
    observeQualification,
    observeAllocation: (phase, elapsedMs) =>
      createLogger('Host:WindowsAllocation').diagnostic('Windows Main allocation timing', {
        phase,
        elapsedMs,
      }),
    profileId: profile.profileId,
    originalLauncherSource: captureHostLauncherSource(profile),
    fingerprintOwner: rawOwner,
    readFingerprintIdentity,
    assertOriginal,
    ...(sources
      ? {
          prepareLauncherSelection: sources.prepareLauncherSelection.bind(sources),
          assertPreparedSelection: sources.assertPreparedSelection.bind(sources),
          sealPreparations: sources.sealPreparations.bind(sources),
          settlePreparations: sources.settlePreparations.bind(sources),
        }
      : {}),
    selectBroker: (reference) => brokers.get(reference) ?? unavailable(),
    async verifyLaunch(spec, executableSha256, broker, admission) {
      // A changed source refuses new work without discarding original cleanup capabilities.
      assertOriginal();
      const references = admission.runtimeSourceOrigin
        ? sources?.readPreparedReferences(admission.runtimeSourceOrigin)
        : undefined;
      const reference = references?.claudeConnection;
      let connection: PreparedClaudeConnection | undefined;
      if (reference) {
        const capturedConnection =
          captureConnection &&
          (await timeMainPhase('claude-connection', captureConnection)(
            reference.projectPath,
            reference
          ));
        if (!capturedConnection) unavailable();
        capturedConnection.assertCurrent();
        assertOriginal();
        connection = await timeMainPhase(
          'claude-connection-proof',
          PreparedClaudeConnection.prepare.bind(PreparedClaudeConnection)
        )(
          capturedConnection.material,
          readFingerprintIdentity(),
          assertOriginal,
          capturedConnection.assertCurrent
        );
        if (!connection.matches(reference)) unavailable();
      }
      let runtimeTransport: PreparedRuntimeTransport | undefined;
      if (references?.runtimeTransport) {
        if (!sources || !admission.runtimeSourceOrigin) unavailable();
        const selected = references.runtimeTransport;
        const origin = structuredClone(admission.runtimeSourceOrigin);
        const identity = readFingerprintIdentity();
        const capturedTransport = captureRuntimeTransport?.() ?? unavailable();
        const current = () => {
          assertOriginal();
          capturedTransport.assertCurrent();
          if (!isDeepStrictEqual(admission.runtimeSourceOrigin, origin)) unavailable();
          sources.assertPreparedSelection(origin, identity);
        };
        current();
        runtimeTransport = await timeMainPhase(
          'runtime-transport',
          PreparedRuntimeTransport.prepare.bind(PreparedRuntimeTransport)
        )(capturedTransport.material, selected.seed, identity, current, current);
        if (!runtimeTransport.matches(selected.reference)) unavailable();
        current();
      }
      const originalRecipe =
        admission.runtimeSourceOrigin === undefined
          ? recipes.find(
              ({ profile: value, launcher }) =>
                launcher.executable.sha256 === executableSha256 &&
                matchesCapturedWindowsLauncher(launcher, spec) &&
                value.windowsBroker &&
                windowsBrokerReference(value.windowsBroker) === windowsBrokerReference(broker) &&
                matchesWindowsLaunchEnvironment(value, spec, plugin)
            )
          : undefined;
      assertOriginal();
      const selectedRecipe: WindowsSourceLaunchSelection | undefined = originalRecipe
        ? {
            ...originalRecipe,
            assertCurrent: () => {
              assertOriginal();
              if (!matchesWindowsLaunchEnvironment(originalRecipe.profile, spec, plugin))
                unavailable();
            },
          }
        : sources?.select(spec, executableSha256, broker, admission, connection, runtimeTransport);
      if (!selectedRecipe) unavailable();
      selectedRecipe.assertCurrent();
      if ((await realpath(spec.cwd)) !== spec.cwd || !(await stat(spec.cwd)).isDirectory())
        unavailable();
      const verifyFileTimed = timeMainPhase('verify-file', verifyFile);
      await verifyFileTimed(broker.path, broker.sha256, true);
      verifyStagedBroker(broker.path, broker.arch, broker.capability ?? 'whole-job-v1');
      for (const file of selectedRecipe.launcher.files)
        await verifyFileTimed(file.path, file.sha256, false);
      selectedRecipe.assertCurrent();
      assertOriginal();
    },
  });
  if (sources) bindMainWindowsRuntimeSources(owner, sources);
  const attach = owner.attach.bind(owner);
  owner.attach = (context) => timeMainCustodyPort(attach(context));
  return owner;
}

/** Fresh same-file checks; this does not claim an OS execute-pinned-image guarantee. */
async function verifyFile(path: string, sha256: string, broker: boolean): Promise<void> {
  const before = await lstat(path, { bigint: true });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    (await realpath(path)) !== path ||
    (broker && (before.nlink !== 1n || before.size > 16n * 1024n * 1024n))
  )
    unavailable();
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await file.stat({ bigint: true });
    if (opened.dev !== before.dev || opened.ino !== before.ino) unavailable();
    const hash = createHash('sha256');
    for await (const chunk of file.createReadStream({
      autoClose: false,
      highWaterMark: 1024 * 1024,
    }))
      hash.update(chunk);
    const after = await file.stat({ bigint: true });
    const current = await lstat(path, { bigint: true });
    if (
      hash.digest('hex') !== sha256 ||
      !current.isFile() ||
      current.isSymbolicLink() ||
      before.dev !== current.dev ||
      before.ino !== current.ino ||
      before.size !== current.size ||
      before.mtimeNs !== current.mtimeNs ||
      before.ctimeNs !== current.ctimeNs ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs ||
      (await realpath(path)) !== path
    )
      unavailable();
  } finally {
    await file.close();
  }
}
