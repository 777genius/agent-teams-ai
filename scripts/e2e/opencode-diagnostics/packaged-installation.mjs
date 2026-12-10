// Installation is setup evidence only. Qualification requires a new owned app/Host.
import assert from 'node:assert/strict';
import { assertV2SupportWarmReuse } from './v2-support-repair.mjs';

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
export function assertV2InstalledSelection(installation, status, support) {
  assert(installation?.installationCompleted === true && installation.run === 'cold-install',
    'Completed cold installation and owned cleanup required before qualification');
  assert(status?.installed === true && status.state === 'ready' && !status.error &&
    status.nativeGeneration === 'v2' && status.v2Support === 'ready' &&
    ['captured-host', 'app-managed'].includes(status.source) &&
    /^[a-f0-9]{64}$/.test(status.sourceRevision ?? ''),
  'Ready original V2 Host selection required after installation');
  assert.equal(status.version, support.native.version, 'Selected native version changed');
  assert.equal(status.engineVersion, support.engineVersion, 'Selected execution engine changed');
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
