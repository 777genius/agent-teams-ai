import { createHash } from 'node:crypto';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { lstat, open, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import {
  captureWindowsLauncher,
  matchesCapturedWindowsLauncher,
  nativeProcessProfileSchema,
  readCapturedMcpBytes,
  readCapturedProfile,
  RetainedWindowsCustody,
  verifyStagedBroker,
  windowsBrokerReference,
} from '@agent-teams/legacy-agent-host/owned-process';

import {
  bindMainWindowsRuntimeSources,
  CapturedWindowsRuntimeSources,
} from './CapturedWindowsRuntimeSources';
import { captureWindowsSourceAssociation } from './capturedWindowsSourceAssociation';
import {
  captureWindowsEnvironmentRecipe,
  matchesWindowsLaunchEnvironment,
} from './matchesWindowsLaunchEnvironment';
import { capturedHostProfileDigest } from './selectedHostProfile';

import type {
  SelectedWindowsProcessProfile,
  WindowsSourceLaunchSelection,
} from './CapturedWindowsRuntimeSources';
import type { WindowsPolicyPlugin } from './matchesWindowsLaunchEnvironment';
import type { SelectedHostProfile } from './selectedHostProfile';
import type { RuntimeSourceGrant } from '@agent-teams/legacy-agent-host/runtime-sources';

function unavailable(): never {
  throw new Error('Captured Main custody unavailable');
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : unavailable();

/** Composition-only opt-in read from the very file/hash passed to the original Host. */
export function readMainWindowsCustodySource(profile: SelectedHostProfile) {
  if (process.platform !== 'win32') return;
  const path = profile.env.LEGACY_AGENT_HOST_PROFILE_PATH;
  const sha256 = profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256;
  if (!path || !sha256) return;
  const source = record(readCapturedProfile(path, sha256));
  const custody = source.processCustody;
  if (
    !custody ||
    typeof custody !== 'object' ||
    Array.isArray(custody) ||
    record(custody).kind !== 'main-windows-v1'
  )
    return;
  if (Object.keys(custody).length !== 1) unavailable();
  const runtime = source.runtime === undefined ? {} : record(source.runtime);
  const selected: SelectedWindowsProcessProfile[] = [];
  for (const [kind, raw] of [
    ['member', runtime.members ?? []],
    ['template', runtime.providerTemplates ?? []],
    ['management', source.management ?? []],
  ] as const) {
    if (!Array.isArray(raw) || raw.length > 256) unavailable();
    for (const candidate of raw) {
      const member = record(candidate);
      if (
        (member.provider !== 'claude' &&
          member.provider !== 'codex' &&
          member.provider !== 'opencode') ||
        (member.provider === 'opencode' &&
          member.nativeGeneration !== undefined &&
          member.nativeGeneration !== 'v1')
      )
        continue;
      const parsed = nativeProcessProfileSchema.parse(candidate);
      if (!parsed.windowsBroker || parsed.windowsBroker.arch !== process.arch) unavailable();
      const association = captureWindowsSourceAssociation(kind, member);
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
  return { path, sha256, source, selected };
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
  sourceGrants: readonly RuntimeSourceGrant[] = []
): RetainedWindowsCustody | undefined {
  const captured = readMainWindowsCustodySource(profile);
  if (!captured) return;
  const { path, sha256, source, selected } = captured;
  const assertOriginal = () => {
    readCapturedProfile(path, sha256);
  };
  const plugin = selected.some((value) => {
    const recipe = value.environmentRecipe;
    return (
      recipe &&
      recipe.kind !== 'management' &&
      recipe.profile.provider === 'opencode' &&
      recipe.profile.protocolRevision === '1.19.4' &&
      !recipe.profile.mcpPolicyPlugin
    );
  })
    ? captureDefaultPolicyPlugin(profile)
    : undefined;
  const sources = sourceGrants.length
    ? new CapturedWindowsRuntimeSources(source, sourceGrants, selected, assertOriginal, plugin)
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
    profileId: profile.profileId,
    profileDigest: capturedHostProfileDigest(profile),
    selectBroker: (reference) => brokers.get(reference) ?? unavailable(),
    async verifyLaunch(spec, executableSha256, broker, admission) {
      // A changed source refuses new work without discarding original cleanup capabilities.
      readCapturedProfile(path, sha256);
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
      if (!originalRecipe) await sources?.prepareSelection(admission);
      readCapturedProfile(path, sha256);
      const selectedRecipe: WindowsSourceLaunchSelection | undefined = originalRecipe
        ? {
            ...originalRecipe,
            assertCurrent: () => {
              assertOriginal();
              if (!matchesWindowsLaunchEnvironment(originalRecipe.profile, spec, plugin))
                unavailable();
            },
          }
        : sources?.select(spec, executableSha256, broker, admission);
      if (!selectedRecipe) unavailable();
      selectedRecipe.assertCurrent();
      if ((await realpath(spec.cwd)) !== spec.cwd || !(await stat(spec.cwd)).isDirectory())
        unavailable();
      await verifyFile(broker.path, broker.sha256, true);
      verifyStagedBroker(broker.path, broker.arch, broker.capability ?? 'whole-job-v1');
      for (const file of selectedRecipe.launcher.files)
        await verifyFile(file.path, file.sha256, false);
      selectedRecipe.assertCurrent();
      readCapturedProfile(path, sha256);
    },
  });
  if (sources) bindMainWindowsRuntimeSources(owner, sources);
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
