// Installation is setup evidence only. Qualification requires a new owned app/Host.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { readPeerInstalledSelection } from '../opencode-native-desktop-environment.ts';
import { assertV2SupportWarmReuse } from './v2-support-repair.mjs';
import { DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION } from '../../../src/features/opencode-runtime-installer/core/domain/hostBootstrapVersion.ts';

const RESTART_REQUIRED =
  'OpenCode support is installed. Restart the app to make it available for teams.';
const samePath = (left, right) => typeof left === 'string' && typeof right === 'string' &&
  left.toLowerCase() === right.toLowerCase();

function processIdentity(value) {
  assert(Number.isSafeInteger(value?.pid) && value.pid > 0 &&
    typeof value.birth === 'string' && Number.isFinite(Date.parse(value.birth)),
  'Owned app/Host PID and birth required');
  return { pid: value.pid, birth: value.birth };
}

async function readV1FilePin(file) {
  assert.equal(await realpath(file), file, 'Original installed file cannot be redirected');
  const before = await lstat(file, { bigint: true });
  assert(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n &&
    before.size > 0n && before.size <= BigInt(Number.MAX_SAFE_INTEGER));
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const hash = createHash('sha256'); let size = 0;
    for await (const chunk of fd.createReadStream({ autoClose: false, end: Number(before.size) })) {
      size += chunk.length; hash.update(chunk);
    }
    assert.equal(BigInt(size), before.size, 'Complete original installed file required');
    for (const current of [await fd.stat({ bigint: true }), await lstat(file, { bigint: true })])
      for (const key of ['dev', 'ino', 'size', 'uid', 'mode', 'nlink', 'mtimeNs', 'ctimeNs'])
        assert.equal(current[key], before[key], 'Original installed file changed during read');
    return { path: file, sha256: hash.digest('hex'), device: String(before.dev),
      inode: String(before.ino), size: String(before.size) };
  } finally { await fd.close(); }
}

function assertV1FilePin(pin, fingerprint) {
  assert(pin && typeof pin.path === 'string' && pin.path && pin.path.length <= 8192 &&
    !pin.path.includes('\0') && pin.path === fingerprint?.path && pin.sha256 === fingerprint?.sha256 &&
    /^[a-f0-9]{64}$/.test(pin.sha256) &&
    ['device', 'inode', 'size'].every(key => typeof pin[key] === 'string' &&
      pin[key].length <= 32 && /^\d+$/.test(pin[key])) &&
    BigInt(pin.size) > 0n,
  'Original installed file identity required');
}

export async function captureV1InstalledFiles(opencode, manifest) {
  const [native, current] = await Promise.all([
    readV1FilePin(opencode.path), readV1FilePin(manifest.path),
  ]);
  assertV1FilePin(native, opencode); assertV1FilePin(current, manifest);
  return { native, manifest: current };
}

/** Called inside the existing live Main/Host bracket, without changing its status. */
export async function prepareV1InstalledSelection(data, status) {
  const installation = data.coldInstallation;
  assert(installation?.installationCompleted === true && installation.run === 'cold-install');
  const files = installation.installedFiles;
  assertV1FilePin(files?.native, installation.opencode);
  assertV1FilePin(files?.manifest, installation.installedManifest);
  const selected = await readPeerInstalledSelection(data.userData, files.native, status, DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION);
  const profile = selected.owner.profile;
  for (const [file, sha, artifact] of [
    [profile.nodeExecutable, profile.nodeSha256, data.artifact.host.node],
    [profile.hostEntry, profile.hostEntrySha256, data.artifact.host.entry],
  ]) assert.deepEqual({ path: file, sha256: sha }, artifact,
    'Current selected owner must use the original staged Host');
  const assertCurrent = async () => {
    assert.deepEqual(await readV1FilePin(files.manifest.path), files.manifest,
      'Original installed manifest identity changed');
    await selected.assertCurrent();
  };
  await assertCurrent();
  return { proof: { version: selected.version, sourceRevision: selected.sourceRevision,
    ownerId: selected.owner.ownerId, ownerRevision: selected.owner.revision,
    descriptorSha256: selected.descriptorSha256,
    profileSha256: profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256, native: files.native }, assertCurrent };
}

/** Preserve the original status, including its restart instruction, without calling it PASS. */
export function retainV2ColdInstallation(evidence) {
  assert(evidence.run === 'cold-install' && evidence.passed === false &&
    evidence.installationCompleted === true && evidence.qualification === undefined &&
    evidence.providerQualified !== true, 'Installation alone cannot qualify a packaged run');
  const status = evidence.outcomes?.opencodeInstalledVersion?.value;
  assert(status?.installed === true && status.source === 'app-managed' &&
    /^2\.\d+\.\d+$/.test(status.version) && status.v2Support === 'ready' &&
    ((status.state === 'ready' && !status.error) ||
      (status.state === 'failed' && status.error === RESTART_REQUIRED)),
  'Verified V2 installation or its explicit restart instruction required');
  assertV2SupportWarmReuse(evidence.v2Support, evidence.v2Support);
  assert.equal(status.version, evidence.v2Support.native.version);
  assert(samePath(status.binaryPath, evidence.v2Support.native.binaryPath));
  assert(samePath(evidence.opencode?.path, status.binaryPath));
  assert.equal(evidence.opencode?.sha256, evidence.v2Support.native.sha256);
  assert.equal(evidence.opencode?.source, 'app-managed');
  assert(evidence.freshDefaultInstall?.requestedGeneration === 'v2');
  assert.equal(evidence.freshDefaultInstall.qualifiedV2Version, evidence.v2Support.engineVersion);
  assert.equal(evidence.freshDefaultInstall.observedVersion, status.version);
  assert.equal(evidence.freshDefaultInstall.observedEngineVersion, evidence.v2Support.engineVersion);
  assert(evidence.artifact && evidence.host?.source === 'bundled-host');
  processIdentity(evidence.host.main);
  processIdentity(evidence.host.host);
  return {
    run: evidence.run, installationCompleted: true, status,
    artifact: evidence.artifact, host: evidence.host, opencode: evidence.opencode,
    v2Support: evidence.v2Support, freshDefaultInstall: evidence.freshDefaultInstall,
  };
}

/** The selected Host reports its original source, not the installer's native binary path. */
export function assertV2InstalledSelection(installation, status, support, { restartPending = false } = {}) {
  assert(installation?.installationCompleted === true && installation.run === 'cold-install',
    'Completed cold installation and owned cleanup required before qualification');
  if (restartPending && status?.state === 'failed') {
    // A support-only repair inside the running app publishes the new support for the next start;
    // the support-repair-restart run then requires the ready original selection.
    assert(status.installed === true && status.error === RESTART_REQUIRED && status.v2Support === 'ready' &&
      status.source === 'app-managed', 'Explicit V2 support restart instruction required after repair');
    assert.equal(status.version, support.native.version, 'Selected native version changed');
    assert.equal(status.compatibleV2Version, support.engineVersion, 'Selected execution engine changed');
  } else {
    assert(status?.installed === true && status.state === 'ready' && !status.error &&
      status.nativeGeneration === 'v2' && status.v2Support === 'ready' &&
      ['captured-host', 'app-managed'].includes(status.source) &&
      /^[a-f0-9]{64}$/.test(status.sourceRevision ?? ''),
    'Ready original V2 Host selection required after installation');
    assert.equal(status.version, support.native.version, 'Selected native version changed');
    assert.equal(status.engineVersion, support.engineVersion, 'Selected execution engine changed');
  }
  assert.deepEqual(support.native, installation.v2Support.native,
    'Installed native selection or bytes changed after installation');
  if (status.binaryPath !== undefined)
    assert(samePath(status.binaryPath, support.native.binaryPath), 'Selected native path changed');
}

export function verifyV2ColdRestart(installation, evidence) {
  assert(installation?.installationCompleted === true && evidence.run === 'cold');
  assert.deepEqual(evidence.artifact, installation.artifact, 'Packaged artifact changed on restart');
  assert.equal(evidence.host?.source, 'bundled-host');
  assertV2SupportWarmReuse(installation.v2Support, evidence.v2Support);
  const proof = { installationRun: installation.run };
  for (const role of ['main', 'host']) {
    const before = processIdentity(installation.host[role]);
    const after = processIdentity(evidence.host[role]);
    assert(before.pid !== after.pid || before.birth !== after.birth,
      `Cold installed qualification requires a new ${role} process`);
    proof[role] = { before, after };
  }
  return proof;
}

/** The existing stable V1 installer has the same setup-only restart boundary. */
export function retainV1ColdInstallation(evidence) {
  assert(evidence.run === 'cold-install' && evidence.passed === false &&
    evidence.installationCompleted === true && evidence.qualification === undefined &&
    evidence.providerQualified !== true, 'Installation alone cannot qualify a packaged run');
  const before = evidence.outcomes?.opencodeVersion?.value;
  assert(before?.installed === false && before.source === 'missing',
    'V1 installation requires the original empty profile');
  const installed = evidence.outcomes?.runtimeSetup?.value;
  const status = evidence.outcomes?.opencodeInstalledVersion?.value;
  for (const value of [installed, status]) {
    assert(value?.installed === true && value.source === 'app-managed' &&
      value.version === DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION &&
      typeof value.binaryPath === 'string' && value.binaryPath &&
      ((value.state === 'ready' && !value.error) || (value.state === 'failed' &&
        value.error === 'OpenCode is installed locally. Restart the app to make it available for teams.')),
    'Qualified V1 installation or its explicit restart instruction required');
  }
  assert(samePath(installed.binaryPath, status.binaryPath), 'Installed native selection changed');
  assert(samePath(evidence.opencode?.path, status.binaryPath));
  assert.equal(evidence.opencode?.source, 'app-managed');
  assert.equal(evidence.opencode?.version, status.version);
  assert(/^[a-f0-9]{64}$/.test(evidence.opencode?.sha256 ?? '') &&
    /^[a-f0-9]{64}$/.test(evidence.installedManifest?.sha256 ?? ''),
  'Installed native and current manifest fingerprints required');
  assertV1FilePin(evidence.installedFiles?.native, evidence.opencode);
  assertV1FilePin(evidence.installedFiles?.manifest, evidence.installedManifest);
  assert(samePath(evidence.managedRuntime?.binaryPath, status.binaryPath));
  assert.equal(evidence.managedRuntime?.version, status.version);
  assert(evidence.managedRuntime.integrity &&
    evidence.managedRuntime.platformPackage !== 'diagnostics-fixture');
  assert(evidence.artifact && evidence.host?.source === 'bundled-host');
  processIdentity(evidence.host.main);
  processIdentity(evidence.host.host);
  return {
    run: evidence.run, installationCompleted: true, status,
    artifact: evidence.artifact, host: evidence.host, opencode: evidence.opencode,
    installedManifest: evidence.installedManifest, managedRuntime: evidence.managedRuntime,
    installedFiles: evidence.installedFiles,
  };
}

export function assertV1InstalledSelection(installation, status, evidence) {
  assert(installation?.installationCompleted === true && installation.run === 'cold-install',
    'Completed cold installation and owned cleanup required before qualification');
  assert(status?.installed === true && status.state === 'ready' && !status.error &&
    status.nativeGeneration === 'v1' &&
    ['captured-host', 'app-managed'].includes(status.source) &&
    /^[a-f0-9]{64}$/.test(status.sourceRevision ?? ''),
  'Ready original V1 Host selection required after installation');
  const proof = evidence.v1Selection;
  assert(proof?.version === DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION && proof.sourceRevision === status.sourceRevision &&
    typeof proof.ownerId === 'string' && proof.ownerId &&
    typeof proof.ownerRevision === 'string' && proof.ownerRevision &&
    [proof.descriptorSha256, proof.profileSha256].every(value => /^[a-f0-9]{64}$/.test(value ?? '')),
  'Original current Host source proof required');
  assert.equal(proof.version, installation.status.version, 'Selected native version changed');
  if (status.version !== undefined)
    assert.equal(status.version, proof.version, 'Selected native version changed');
  assert.deepEqual(proof.main, evidence.host.main, 'Original Main changed during source read');
  assert.deepEqual(proof.host, evidence.host.host, 'Original Host changed during source read');
  assert.deepEqual(proof.native, installation.installedFiles.native);
  assert.deepEqual(evidence.installedFiles, installation.installedFiles,
    'Original installed physical files changed');
  assert.deepEqual(evidence.opencode, installation.opencode,
    'Installed native selection or bytes changed after installation');
  assert.deepEqual(evidence.installedManifest, installation.installedManifest,
    'Installed native manifest bytes changed after installation');
  assert.deepEqual(evidence.managedRuntime, installation.managedRuntime);
  if (status.binaryPath !== undefined)
    assert(samePath(status.binaryPath, installation.opencode.path), 'Selected native path changed');
}

export function verifyV1ColdRestart(installation, evidence) {
  assert(installation?.installationCompleted === true && evidence.run === 'cold');
  assert.deepEqual(evidence.artifact, installation.artifact, 'Packaged artifact changed on restart');
  assert.equal(evidence.host?.source, 'bundled-host');
  const proof = { installationRun: installation.run };
  for (const role of ['main', 'host']) {
    const before = processIdentity(installation.host[role]);
    const after = processIdentity(evidence.host[role]);
    assert(before.pid !== after.pid || before.birth !== after.birth,
      `Cold installed qualification requires a new ${role} process`);
    proof[role] = { before, after };
  }
  return proof;
}
