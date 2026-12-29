// windows-product-native-identity.mjs observes the original Windows Host selection and native actor lineage for the product TEST scenario. Its failure observations retain closed metadata from existing output and build files without granting launch authority or exporting private text.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import { readWindowsConfigureDetails } from './opencode-diagnostics/platform.mjs';

export const sameWindowsExecutable = (left, right) =>
  typeof left === 'string' && left.length > 0 && typeof right === 'string' && right.length > 0 &&
  path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase();

/** Failure diagnostics from existing output only; missing observations never establish readiness. */
export function projectWindowsHostStartupLogs(log) {
  const text = typeof log === 'string' ? log.slice(-28_000) : '';
  const prefix = '[HostStartup] Host unavailable; team launch remains disabled';
  const at = text.lastIndexOf(prefix);
  const warning = at < 0 ? '' : text.slice(at + prefix.length, at + prefix.length + 256);
  const reason = /^\s*\{\s*reason:\s*(['"])([^'"\r\n]{1,80})\1\s*\}/.exec(warning)?.[2];
  const reasons = ['node-missing', 'host-entry-missing', 'providers-unavailable',
    'opencode-support-missing', 'account-settings-changed', 'selection-failed', 'initialization-failed'];
  const stagingPrefix = 'Host native staging could not finish; opening the desktop to report resource availability:';
  const stagingAt = text.lastIndexOf(stagingPrefix);
  const stagingError = stagingAt < 0 ? '' : text.slice(stagingAt + stagingPrefix.length).split(/\r?\n/, 1)[0].trim();
  const stagingReasons = new Map([
    ['Windows build SystemRoot unavailable', 'windows-system-root'],
    ['Installed cmake.exe unavailable', 'cmake'],
    ['Native build failed', 'broker-build'],
    ['Existing staged Node differs from selected profile', 'node-profile'],
    ['Staged Node version mismatch', 'node-version'],
    ['Unsupported Node artifact profile', 'node-artifact'],
  ]);
  const brokerPrefix = 'HOST_NATIVE_BROKER_BUILD_FAILURE ', brokerAt = text.lastIndexOf(brokerPrefix);
  const previousStagingAt = stagingAt > 0 ? text.lastIndexOf(stagingPrefix, stagingAt - 1) : -1;
  let nativeBrokerBuildFailure = null;
  if (stagingError === 'Native build failed' && brokerAt >= 0 && brokerAt > previousStagingAt && brokerAt < stagingAt) {
    const line = text.slice(brokerAt + brokerPrefix.length).split(/\r?\n/, 1)[0];
    try {
      const value = Buffer.byteLength(line, 'utf8') <= 512 ? JSON.parse(line) : null;
      const signals = [null, 'SIGTERM', 'SIGKILL', 'SIGINT', 'SIGABRT', 'SIGSEGV', 'SIGBREAK', 'other'];
      const codes = [null, 'EACCES', 'EAGAIN', 'EBUSY', 'EINVAL', 'ENOENT', 'ENOEXEC', 'ENOMEM', 'ENOBUFS', 'EPERM', 'ETIMEDOUT', 'other'];
      if (value && Object.keys(value).sort().join('|') === 'errorCode|phase|signal|status' &&
          ['configure', 'build'].includes(value.phase) && (value.status === null || Number.isSafeInteger(value.status)) &&
          signals.includes(value.signal) && codes.includes(value.errorCode) &&
          (value.status !== 0 || value.errorCode !== null)) {
        nativeBrokerBuildFailure = { phase: value.phase, status: value.status, signal: value.signal, errorCode: value.errorCode };
      }
    } catch { /* Missing or malformed diagnostics remain unclassified. */ }
  }
  return { diagnosticOnly: true,
    hostUnavailableReason: reasons.includes(reason) ? reason : null,
    nativeStagingFailureObserved: stagingAt >= 0,
    nativeStagingError: stagingAt < 0 ? null : stagingReasons.get(stagingError) ?? 'unclassified',
    nativeBrokerBuildFailure };
}

/** readWindowsHostStartupFailure retains closed configure fields after an observed broker staging failure.
 * Pass the original launcher birth so prior development builds remain ineligible;
 * absent or invalid observations preserve the original startup failure without inferring its cause. */
export async function readWindowsHostStartupFailure(repository, launcherBirth, log) {
  const startup = projectWindowsHostStartupLogs(log);
  if (startup.nativeStagingError !== 'broker-build') return startup;
  // The original launcher birth excludes build outputs retained from an earlier
  // development session; the existing reader also bounds and validates each file.
  const buildRoot = path.join(repository, '.legacy-host-download', 'windows-broker-build', process.arch);
  return { ...startup, nativeBrokerConfigure: await readWindowsConfigureDetails(buildRoot, launcherBirth, log) };
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Read-only evidence from the existing current publication; never a launch or auth grant. */
export function readWindowsClaudeConnectionReference(index, original, projectPath) {
  assert(index && [1, 2].includes(index.schemaVersion));
  assert(Array.isArray(index.records) && index.records.length <= 1024);
  assert(Array.isArray(index.current) && index.current.length <= 256);
  const current = index.current.flatMap(pointer => {
    const matches = index.records.filter(record => record.grant?.targetId === pointer.sourceId &&
      record.revision === pointer.revision && record.commandId === pointer.commandId);
    assert.equal(matches.length, 1, 'Each current source must retain one original publication');
    return matches;
  });
  const selected = current.filter(record => record.grant.runtimeId === 'claude' &&
    record.grant.ownerId === original.ownerId && record.grant.ownerRevision === original.ownerRevision &&
    original.management.some(scope => scope.profileId === record.grant.profileId &&
      scope.configRevision === record.grant.configRevision && scope.contextId === record.grant.contextId &&
      scope.projectPath === record.grant.projectPath) &&
    // An inherited Auto connection is scoped to no project; any project stamp must be this one.
    [null, projectPath].includes(record.candidate?.claudeConnection?.projectPath));
  assert.equal(selected.length, 1, 'Exactly one current original Claude project source is required');
  const record = selected[0], candidate = record.candidate, reference = candidate.claudeConnection;
  assert.deepEqual(Object.keys(candidate).sort(), ['sourceKind', 'executable', 'claudeConnection'].sort());
  assert.equal(candidate.sourceKind, 'captured');
  assert(sameWindowsExecutable(candidate.executable?.path, original.native.path));
  assert.equal(candidate.executable.sha256, original.native.sha256);
  assert.deepEqual(Object.keys(reference).sort(),
    ['version', 'fingerprint', 'fingerprintKdf', 'projectPath', 'credential'].sort(),
    'Only the private connection reference may enter durable source evidence');
  assert.equal(reference.version, 1);
  assert.match(reference.fingerprint, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(reference.fingerprintKdf).sort(), ['salt', 'version']);
  assert.equal(reference.fingerprintKdf.version, 1);
  assert.match(reference.fingerprintKdf.salt, /^[a-f0-9]{32}$/);
  assert.deepEqual(reference.credential, { source: 'environment' },
    'This isolated scenario must retain its captured environment connection');
  assert.match(record.grant.targetId, /^[a-f0-9]{64}$/);
  assert.match(record.revision, /^[a-f0-9]{64}$/);
  return Object.freeze({ sourceId: record.grant.targetId, revision: record.revision,
    connection: Object.freeze({ ...reference,
      fingerprintKdf: Object.freeze({ ...reference.fingerprintKdf }),
      credential: Object.freeze({ ...reference.credential }) }) });
}

/** Observe the actual normal startup selection; never manufacture or inject a descriptor. */
export async function readDefaultWindowsHostSelection(userDataRoot, modelBaseUrl) {
  const model = new URL(modelBaseUrl);
  assert.equal(model.protocol, 'http:');
  assert.equal(model.hostname, '127.0.0.1', 'Only the owned loopback model is eligible');
  assert(model.port && !model.username && !model.password);
  const root = await realpath(path.join(userDataRoot, 'agent-backend', 'host'));
  const readLocal = async (file, sha256) => {
    const resolved = await realpath(file), relative = path.relative(root, resolved);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative),
      'Captured Host files must stay within the owned TEST profile');
    const info = await lstat(file);
    assert(info.isFile() && !info.isSymbolicLink() && info.size <= 8 * 1024 * 1024);
    const bytes = await readFile(file);
    if (sha256 !== undefined) {
      assert.match(sha256, /^[a-f0-9]{64}$/);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256,
        'Normal startup selection bytes changed');
    }
    return JSON.parse(bytes.toString('utf8'));
  };
  const pointer = await readLocal(path.join(root, 'current-selection.json'));
  assert.equal(pointer.version, 1);
  const descriptor = await readLocal(pointer.descriptor.path, pointer.descriptor.sha256);
  assert.equal(descriptor.owners.length, 1, 'One normal startup owner is required');
  const owner = descriptor.owners[0];
  const selected = owner.profile.env;
  const profile = await readLocal(selected.LEGACY_AGENT_HOST_PROFILE_PATH,
    selected.LEGACY_AGENT_HOST_PROFILE_SHA256);
  assert.equal(profile.processCustody?.kind, 'main-windows-v1',
    'Native product proof requires normal Main-owned Windows custody');
  const templates = profile.runtime.providerTemplates.filter(row => row.provider === 'claude');
  assert.equal(templates.length, 1);
  const native = templates[0];
  // The normal Host captures these privately, after startup. Requiring them in
  // the durable base seed would contradict the production connection boundary.
  for (const key of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'])
    assert(!Object.hasOwn(native.environment, key), 'Private connection material must not enter the base seed');
  assert(native.windowsBroker, 'Normal startup must capture its original Windows broker');
  assert.equal(path.win32.basename(native.executable.path).toLowerCase(), 'claude.exe');
  assert.equal(path.win32.basename(native.windowsBroker.path).toLowerCase(), 'owned-process-broker.exe');
  assert.equal(await digest(native.executable.path), native.executable.sha256);
  assert.equal(await digest(native.windowsBroker.path), native.windowsBroker.sha256);
  const manifest = JSON.parse(await readFile(path.join(path.dirname(native.executable.path), 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@anthropic-ai/claude-agent-sdk-win32-' + process.arch,
    'Ordinary discovery must select the shipped official native SDK binary');
  const management = profile.management.filter(row => row.provider === 'claude');
  assert.equal(management.length, 1);
  assert.equal(manifest.version, management[0].sdkRevision);
  const original = {
    ownerId: owner.ownerId, ownerRevision: owner.revision, native: { ...native.executable },
    management: descriptor.management.filter(scope => scope.runtimeId === 'claude' &&
      scope.owner.ownerId === owner.ownerId && scope.owner.revision === owner.revision),
  };
  assert(original.management.length > 0);
  const readConnectionReference = async projectPath => {
    // Pointer/profile re-reads fence the actual original owner; publication reads
    // are passive and contain no credential or model-server response bytes.
    assert.deepEqual(await readLocal(path.join(root, 'current-selection.json')), pointer);
    await readLocal(pointer.descriptor.path, pointer.descriptor.sha256);
    await readLocal(selected.LEGACY_AGENT_HOST_PROFILE_PATH, selected.LEGACY_AGENT_HOST_PROFILE_SHA256);
    const source = await readLocal(path.join(owner.storageRoot, 'runtime-sources', 'index.json'));
    return readWindowsClaudeConnectionReference(source, original, await realpath(projectPath));
  };
  return Object.freeze({
    descriptorSha256: pointer.descriptor.sha256,
    profileSha256: selected.LEGACY_AGENT_HOST_PROFILE_SHA256,
    native: Object.freeze({ ...native.executable }),
    broker: Object.freeze({ path: native.windowsBroker.path, sha256: native.windowsBroker.sha256 }),
    sdkVersion: manifest.version,
    readConnectionReference,
  });
}

/** The real Bash tool runs this finite native query. No command lines or provider secrets are saved. */
export function nativeIdentityCommand(markerPath, nonce, marker) {
  assert.equal(typeof markerPath, 'string');
  assert.match(nonce, /^[a-f0-9-]{36}$/);
  const quoted = value => "'" + value.replaceAll("'", "''") + "'";
  const source = "$ErrorActionPreference='Stop';$rows=@();$current=[int]$PID;" +
    "for($i=0;$i -lt 16 -and $current -gt 0;$i++){" +
    "$p=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$current) -ErrorAction Stop;" +
    "if(-not $p){break};if($null -eq $p.CreationDate){throw 'Native birth missing'};" +
    "$rows+=@{pid=[int]$p.ProcessId;parent=[int]$p.ParentProcessId;" +
    "creation=([datetime]$p.CreationDate).ToUniversalTime().ToString('o',[System.Globalization.CultureInfo]::InvariantCulture);" +
    "executable=[string]$p.ExecutablePath};$current=[int]$p.ParentProcessId};" +
    "$value=@{nonce=" + quoted(nonce) + ";ancestors=$rows}|ConvertTo-Json -Depth 4 -Compress;" +
    "[System.IO.File]::WriteAllText(" + quoted(markerPath) + ",$value);" +
    "Write-Output " + quoted(marker);
  return 'powershell.exe -NoProfile -NonInteractive -EncodedCommand ' + Buffer.from(source, 'utf16le').toString('base64');
}

/** Birth plus original ancestry binds the actual member tool to this SDK root, Job broker and Main. */
export async function captureWindowsNativeActor(evidence, nonce, selection, main, getProcess) {
  assert.equal(evidence.nonce, nonce);
  const ancestors = evidence.ancestors;
  assert(Array.isArray(ancestors) && ancestors.length > 2 && ancestors.length <= 16);
  const seen = new Set();
  for (let i = 0; i < ancestors.length; i++) {
    const actor = ancestors[i];
    assert(Number.isSafeInteger(actor.pid) && actor.pid > 0 && !seen.has(actor.pid));
    seen.add(actor.pid);
    assert.equal(typeof actor.creation, 'string');
    assert(Number.isFinite(Date.parse(actor.creation)));
    if (i + 1 < ancestors.length) assert.equal(actor.parent, ancestors[i + 1].pid);
  }
  const originalMain = ancestors.findIndex(actor => actor.pid === main.pid && actor.creation === main.creation);
  assert(originalMain > 1, 'Tool ancestry must reach this exact original Electron Main');
  const owned = ancestors.slice(1, originalMain);
  const natives = owned.filter(actor => sameWindowsExecutable(actor.executable, selection.native.path));
  const brokers = owned.filter(actor => sameWindowsExecutable(actor.executable, selection.broker.path));
  assert.equal(natives.length, 1, 'One captured official SDK actor must own the tool');
  assert.equal(brokers.length, 1, 'One captured original Job broker must own the SDK actor');
  const start = ancestors.indexOf(natives[0]), brokerAt = ancestors.indexOf(brokers[0]);
  assert(brokerAt > start, 'The Job broker must be an ancestor of this SDK actor');
  let member, launcher;
  const lineage = [];
  for (const before of ancestors.slice(start, originalMain + 1)) {
    const current = await getProcess(before.pid);
    assert(current && current.creation === before.creation && current.parent === before.parent &&
      sameWindowsExecutable(current.executable, before.executable),
    'Original Windows actor changed before native ancestry confirmation');
    if (before === natives[0]) member = current;
    if (before === brokers[0]) launcher = current;
    lineage.push({ pid: current.pid, creation: current.creation, executable: current.executable });
  }
  assert(member && launcher);
  return { member, launcher, lineage };
}
