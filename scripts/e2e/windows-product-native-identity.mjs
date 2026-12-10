import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

export const sameWindowsExecutable = (left, right) =>
  typeof left === 'string' && left.length > 0 && typeof right === 'string' && right.length > 0 &&
  path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase();

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Observe the actual normal startup selection; never manufacture or inject a descriptor. */
export async function readDefaultWindowsHostSelection(userDataRoot, modelBaseUrl) {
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
  assert.equal(native.environment.ANTHROPIC_BASE_URL, modelBaseUrl,
    'The captured official SDK must use only this TEST loopback model');
  assert.equal(native.environment.ANTHROPIC_API_KEY, 'synthetic-owned-key');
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
  return Object.freeze({
    descriptorSha256: pointer.descriptor.sha256,
    profileSha256: selected.LEGACY_AGENT_HOST_PROFILE_SHA256,
    native: Object.freeze({ ...native.executable }),
    broker: Object.freeze({ path: native.windowsBroker.path, sha256: native.windowsBroker.sha256 }),
    sdkVersion: manifest.version,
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
