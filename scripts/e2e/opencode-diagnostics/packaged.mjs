import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { lstat, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { verifyCandidatePayload } from './stage-candidate.mjs';
import { isolatedEnvironment, processes, ownedTree, sameIdentity, powershell } from './platform.mjs';

export function packagedRefreshControlState(control) {
  if (!control)
    return { present: false, connected: false, rendered: false, disabled: null, title: null };
  const style = control.ownerDocument.defaultView.getComputedStyle(control);
  const rect = control.getBoundingClientRect();
  return {
    present: true,
    connected: control.isConnected === true,
    rendered:
      control.getClientRects().length > 0 &&
      rect.width > 0 &&
      rect.height > 0 &&
      style.display !== 'none' &&
      !['hidden', 'collapse'].includes(style.visibility) &&
      style.opacity !== '0',
    disabled: control.disabled === true,
    title: String(control.getAttribute('title') || '').slice(0, 256),
  };
}

export function packagedSettingsPreparationState(document, readControl) {
  const list = document.querySelector(
    '[role="dialog"] [data-testid="runtime-provider-catalog-list"]'
  );
  const skeleton = document.querySelector(
    '[role="dialog"] [data-testid="runtime-provider-loading-skeleton"]'
  );
  return {
    catalog: {
      state: list && !skeleton ? 'ready' : 'loading',
      listPresent: Boolean(list),
      skeletonPresent: Boolean(skeleton),
    },
    control: readControl(
      document.querySelector('[role="dialog"] [data-testid="runtime-provider-refresh-catalog"]')
    ),
  };
}

export function packagedSettingsRequestsSettled(requests) {
  return Boolean(
    requests?.overflow === false &&
    Array.isArray(requests.records) &&
    requests.records.length > 0 &&
    requests.records.every(
      (record) => record?.completedAt && record.response && !record.error && !record.response.error
    )
  );
}

export function packagedSettingsRequestObservation(requests) {
  const records = Array.isArray(requests?.records) ? requests.records : null;
  return {
    overflow: typeof requests?.overflow === 'boolean' ? requests.overflow : null,
    count: records?.length ?? null,
    completed: records?.filter((record) => record?.completedAt && record.response).length ?? null,
    errors: records?.filter((record) => record?.error || record?.response?.error).length ?? null,
    settled: packagedSettingsRequestsSettled(requests),
  };
}

function packagedPreparationReason(sample, phase) {
  if (typeof sample?.catalog?.state !== 'string' || !sample.catalog.state.trim())
    return 'catalog-unavailable';
  if (sample.catalog.state === 'loading') return 'catalog-loading';
  if (!sample.control?.present) return 'control-missing';
  if (!sample.control.connected) return 'control-disconnected';
  if (!sample.control.rendered) return 'control-hidden';
  if (sample.control.disabled !== false) return 'control-disabled';
  if (phase === 'settings' ? sample.requestsSettled !== true : sample.requestsSettled === false)
    return 'requests-unsettled';
  return 'ready';
}

export async function waitForPackagedRefreshPreparation(
  read,
  {
    phase = 'dashboard',
    now = () => performance.now(),
    pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}
) {
  assert(['dashboard', 'settings'].includes(phase));
  const [budgetMs, maxSamples, intervalMs] =
    phase === 'settings' ? [90000, 360, 250] : [120000, 240, 500];
  const startedAt = now();
  let sample;
  let samples = 0;
  let lastReason = 'catalog-unavailable';
  const expired = Symbol('preparation deadline');
  const result = (ready, readTimedOut = false) => ({
    ...sample,
    ready,
    phase,
    budgetMs,
    maxSamples,
    samples,
    elapsedMs: now() - startedAt,
    lastReason,
    timedOut: !ready,
    readTimedOut,
  });
  for (; samples < maxSamples; ) {
    const remaining = budgetMs - (now() - startedAt);
    if (remaining <= 0) break;
    let timer;
    const next = await Promise.race([
      Promise.resolve().then(read),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(expired), remaining);
      }),
    ]).finally(() => clearTimeout(timer));
    if (next === expired) return result(false, true);
    sample = next;
    samples++;
    lastReason = packagedPreparationReason(sample, phase);
    const afterRead = budgetMs - (now() - startedAt);
    if (afterRead >= 0 && lastReason === 'ready') return result(true);
    if (afterRead <= 0) break;
    await pause(Math.min(intervalMs, afterRead));
  }
  return result(false);
}

export function packagedArguments(args, platform = process.platform) {
  assert.equal(platform, 'win32', 'Packaged harness requires Windows');
  assert([2, 4, 6].includes(args.length), 'Expected executable and bounded supported options');
  assert.equal(args[0], '--packaged-executable');
  const executable = args[1];
  assert(
    /^[a-z]:[\\/]/i.test(executable) &&
      /\.exe$/i.test(executable) &&
      !/[\x00-\x1f"<>|*?]/.test(executable) &&
      !executable.slice(2).includes(':'),
    'Expected a local absolute unpacked .exe path, not an installer, UNC path or command'
  );
  assert(!/(?:setup|uninstall)/i.test(path.win32.basename(executable)), 'Installer refused');
  const options = new Map();
  for (let index = 2; index < args.length; index += 2) {
    assert(
      !options.has(args[index]) && ['--runtime-setup', '--candidate-evidence'].includes(args[index])
    );
    options.set(args[index], args[index + 1]);
  }
  if (options.has('--runtime-setup'))
    assert(['app-install', 'app-install-v2-repair'].includes(options.get('--runtime-setup')));
  const candidateEvidence = options.get('--candidate-evidence');
  assert(options.get('--runtime-setup') !== 'app-install-v2-repair' || !candidateEvidence,
    'Published V2 repair cannot use candidate evidence');
  if (candidateEvidence)
    assert(
      /^[a-z]:[\\/]/i.test(candidateEvidence) &&
        path.win32.basename(candidateEvidence) === 'runtime-candidate-evidence.json' &&
        !/[\x00-\x1f"<>|*?]/.test(candidateEvidence)
    );
  return {
    executable,
    runtimeSetup: options.get('--runtime-setup') ?? 'none',
    ...(candidateEvidence ? { candidateEvidence } : {}),
  };
}

export function containedPath(candidate, base, paths = path) {
  const relative = paths.relative(base, candidate);
  return (
    relative !== '' &&
    !relative.startsWith(`..${paths.sep}`) &&
    relative !== '..' &&
    !paths.isAbsolute(relative)
  );
}

export async function fingerprint(file) {
  const resolved = await realpath(file);
  assert((await stat(resolved)).isFile(), 'Artifact must be a file');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(resolved)) hash.update(chunk);
  return { path: resolved, sha256: hash.digest('hex') };
}

// Observe the ordinary staged inputs; never write a profile or select a replacement Host.
export async function packagedHostArtifact(resources, platform = `${process.platform}-${process.arch}`) {
  assert.match(platform, /^win32-(?:x64|arm64)$/);
  const root = await realpath(path.join(resources, 'legacy-agent-host'));
  assert(containedPath(root, await realpath(resources)), 'Host resources escape the app');
  const packageManifest = await fingerprint(path.join(root, 'host/packages/0000/package.json'));
  const entry = await fingerprint(path.join(root, 'host/packages/0000/dist/cli.js'));
  const hostPackage = JSON.parse(await readFile(packageManifest.path, 'utf8'));
  assert(hostPackage.name === '@agent-teams/legacy-agent-host' && hostPackage.type === 'module' &&
    hostPackage.exports?.['./cli'] === './dist/cli.js', 'Staged Host package identity mismatch');
  const lock = JSON.parse(await readFile(new URL('../../../legacy-host.lock.json', import.meta.url), 'utf8'));
  assert(lock.schemaVersion === 1 && /^\d+\.\d+\.\d+$/.test(lock.nodeVersion) &&
    /^[a-f0-9]{64}$/.test(lock.platforms?.[platform]?.sha256), 'Pinned Node identity unavailable');
  const versions = (await readdir(path.join(root, 'node'))).filter(name => /^v\d+\.\d+\.\d+$/.test(name));
  assert.equal(versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1),
    `v${lock.nodeVersion}`, 'Default Host must select the pinned staged Node');
  const nodeRoot = path.join(root, 'node', `v${lock.nodeVersion}`, platform);
  const nodeManifest = await fingerprint(path.join(nodeRoot, 'manifest.json'));
  const node = await fingerprint(path.join(nodeRoot, 'node.exe'));
  const staged = JSON.parse(await readFile(nodeManifest.path, 'utf8'));
  assert(staged.schemaVersion === 1 && staged.platform === platform && staged.version === lock.nodeVersion &&
    staged.executable === 'node.exe' && staged.archiveSha256 === lock.platforms[platform].sha256 &&
    staged.binarySha256 === node.sha256, 'Staged Node differs from its pinned manifest');
  for (const file of [packageManifest, entry, nodeManifest, node])
    assert(containedPath(file.path, root), 'Staged Host input escapes its packaged resource root');
  return { packageManifest, entry, nodeManifest, node, platform, version: staged.version };
}

export async function packagedArtifact(executable, candidateEvidenceFile) {
  const app = await fingerprint(executable);
  const resources = path.join(path.dirname(app.path), 'resources');
  const archive = await fingerprint(path.join(resources, 'app.asar'));
  const orchestrator = await fingerprint(path.join(resources, 'runtime/claude-multimodel.exe'));
  const host = await packagedHostArtifact(resources);
  let candidate;
  const candidatePath = path.join(resources, 'runtime/TEST-CANDIDATE.json');
  assert(candidateEvidenceFile || !existsSync(candidatePath), 'Ambient TEST candidate refused');
  if (candidateEvidenceFile) {
    candidate = JSON.parse(await readFile(candidateEvidenceFile, 'utf8'));
    assert(
      candidate.schemaVersion === 2 &&
        candidate.testOnly === true &&
        candidate.repository === '777genius/agent_teams_orchestrator' &&
        /^sha256:[a-f0-9]{64}$/.test(candidate.artifactDigest ?? '') &&
        /^[a-f0-9]{64}$/.test(candidate.payloadReceiptSha256 ?? '')
    );
    const { payloadReceiptSha256, allowedPrunedRoots, ...staged } = candidate;
    assert(payloadReceiptSha256 && Array.isArray(allowedPrunedRoots));
    assert.deepEqual(JSON.parse(await readFile(candidatePath, 'utf8')), staged);
    await verifyCandidatePayload(path.join(resources, 'runtime'), candidate, { packaged: true });
  }
  const renderer = path.join(resources, 'app.asar.unpacked/out/renderer/index.html');
  const rendererArtifact = await fingerprint(renderer);
  for (const item of [archive, orchestrator, rendererArtifact])
    assert(containedPath(item.path, path.dirname(app.path)), 'Packaged resource escapes artifact');
  return {
    app,
    archive,
    orchestrator,
    host,
    ...(candidate ? { candidate } : {}),
    rendererArtifact,
    // Electron loadFile uses the virtual asar path even though renderer files are unpacked.
    renderer: path.join(resources, 'app.asar/out/renderer/index.html'),
  };
}

// The normal status API reads the selected Host's health/handshake. Bind that response to the
// original staged files and the same currently owned Node [Host cli.js] process on both sides.
export async function packagedHostProvenance(data, readHealth, {
  census = processes, query = powershell, main,
} = {}) {
  assert.equal(data.platform, 'win32');
  assert.equal(data.artifact.host.platform, `win32-${process.arch}`);
  const readCurrent = async () => {
    assert.deepEqual(await packagedHostArtifact(path.dirname(data.artifact.archive.path),
      data.artifact.host.platform), data.artifact.host, 'Packaged Host inputs changed');
    const owner = main ?? data.launcher;
    assert(owner?.birth, 'Original process owner required');
    const snapshot = census([owner.pid]);
    const owned = ownedTree(snapshot, owner);
    const samePath = (left, right) => typeof left === 'string' &&
      path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase();
    const mains = main
      ? snapshot.filter(row => row.pid === main.pid && samePath(row.executable, data.artifact.app.path))
      : owned.filter(row => row.parent === owner.pid && samePath(row.executable, data.artifact.app.path));
    assert.equal(mains.length, 1, 'One actual owned packaged main process required');
    if (main) assert.equal(mains[0].parent, main.parent, 'Original packaged main parent changed');
    const hosts = owned.filter(row => row.parent === mains[0].pid &&
      samePath(row.executable, data.artifact.host.node.path));
    assert.equal(hosts.length, 1, 'One actual staged Host child required');
    const host = hosts[0];
    assert(Number.isSafeInteger(host.pid) && host.pid > 0);
    const current = JSON.parse(query(`$p = @(Get-CimInstance Win32_Process -Filter 'ProcessId=${host.pid}'); ` +
      "if($p.Count -ne 1 -or !$p[0].CreationDate -or !$p[0].ExecutablePath -or !$p[0].CommandLine) { throw 'Host identity unavailable' }; " +
      "[pscustomobject]@{pid=[int]$p[0].ProcessId; parent=[int]$p[0].ParentProcessId; birth=$p[0].CreationDate.ToUniversalTime().ToString('o'); executable=$p[0].ExecutablePath; command=$p[0].CommandLine} | ConvertTo-Json -Compress"
    ).replace(/^\uFEFF/, '').trim());
    sameIdentity(host, current);
    assert.equal(current.parent, mains[0].pid, 'Host parent changed');
    assert(samePath(current.executable, data.artifact.host.node.path), 'Host executable changed');
    const forms = value => /\s/.test(value) ? [`"${value}"`] : [value, `"${value}"`];
    const commands = forms(data.artifact.host.node.path).flatMap(node =>
      forms(data.artifact.host.entry.path).map(entry => `${node} ${entry}`.toLowerCase()));
    assert(typeof current.command === 'string' && commands.includes(current.command.toLowerCase()),
      'Selected Node must run only the exact staged Host entry');
    const identity = row => ({ pid: row.pid, parent: row.parent, birth: row.birth, executable: row.executable });
    return { main: identity(mains[0]), host: identity(host) };
  };
  const before = await readCurrent();
  const health = await readHealth();
  assert(health?.installed === true && health.launchError === null && health.binaryPath === null &&
    health.displayName === 'Agent Teams Host' && health.installedVersion === 'desktop-host',
  'Normal selected Host did not confirm readiness');
  assert.deepEqual(await readCurrent(), before, 'Owned Host changed during its health read');
  return { source: 'bundled-host', buildId: health.installedVersion, ...before, artifact: data.artifact.host };
}

export function packagedEnvironment(data, inherited = process.env, paths = path) {
  // Reuse the existing allowlist, then discard all fixture/runtime/build overrides.
  const base = isolatedEnvironment(
    { ...data, bin: '', node: '', orchestrator: '', opencode: '' },
    inherited
  );
  const systemRoot = Object.entries(inherited).find(
    ([key]) => key.toLowerCase() === 'systemroot'
  )?.[1];
  assert(systemRoot && paths.isAbsolute(systemRoot), 'SystemRoot required');
  const env = {};
  for (const key of [
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'TMP',
    'TEMP',
    'TMPDIR',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_CACHE_HOME',
    'XDG_STATE_HOME',
    'AGENT_TEAMS_ELECTRON_USER_DATA_DIR',
    'AGENT_TEAMS_ELECTRON_CLAUDE_ROOT',
  ])
    env[key] = base[key];
  // Preserve OS/module plumbing already allowed by the shared sandbox environment.
  for (const [key, value] of Object.entries(base))
    if (
      /^(ProgramFiles(?:\(x86\))?|ProgramW6432|CommonProgramFiles(?:\(x86\))?|CommonProgramW6432|PSModulePath)$/i.test(
        key
      )
    )
      env[key] = value;
  // No inherited PATH, NVM, shell, provider keys, Node or CLI overrides.
  env.SystemRoot = systemRoot;
  env.WINDIR = systemRoot;
  env.ComSpec = paths.join(systemRoot, 'System32/cmd.exe');
  env.PATHEXT = '.COM;.EXE;.BAT;.CMD';
  env.PATH = [
    paths.join(systemRoot, 'System32'),
    systemRoot,
    paths.join(systemRoot, 'System32/WindowsPowerShell/v1.0'),
  ].join(paths.delimiter);
  return env;
}

async function createProfileDirectory(directory, root) {
  const ownedRoot = await realpath(root);
  let ancestor = directory;
  for (;;) {
    try {
      await lstat(ancestor);
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(ancestor);
      assert.notEqual(parent, ancestor, 'No existing profile ancestor');
      ancestor = parent;
    }
  }
  const resolvedAncestor = await realpath(ancestor);
  assert(
    resolvedAncestor === ownedRoot || containedPath(resolvedAncestor, ownedRoot),
    'Profile junction escapes sandbox before directory creation'
  );
  await mkdir(directory, { recursive: true });
  assert(containedPath(await realpath(directory), ownedRoot), 'Profile junction escapes sandbox');
}

export async function prepareExistingProject(data) {
  assert(data.project && containedPath(data.project, data.root), 'Project escapes sandbox');
  await createProfileDirectory(data.project, data.root);
  const sentinel = path.join(data.project, 'existing-project-sentinel.txt');
  await writeFile(sentinel, 'preserve-existing-project\n', { flag: 'wx' });
  assert(containedPath(await realpath(sentinel), await realpath(data.project)));
  return sentinel;
}

export async function preparePackagedProfile(data, inherited = process.env) {
  const env = packagedEnvironment(data, inherited);
  for (const key of [
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'TMP',
    'TEMP',
    'TMPDIR',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_CACHE_HOME',
    'XDG_STATE_HOME',
    'AGENT_TEAMS_ELECTRON_USER_DATA_DIR',
    'AGENT_TEAMS_ELECTRON_CLAUDE_ROOT',
  ]) {
    assert(containedPath(env[key], data.root), `Profile escapes sandbox: ${key}`);
    await createProfileDirectory(env[key], data.root);
  }
  // Production Windows resolver skips login-shell env; its common install/NVM roots
  // are all under disposable HOME/APPDATA when ProgramFiles and NVM are absent.
  for (const dir of env.PATH.split(path.delimiter)) {
    for (const name of ['opencode', 'claude-multimodel']) {
      for (const suffix of ['', '.exe', '.cmd', '.bat'])
        assert(!existsSync(path.join(dir, name + suffix)), 'Installed runtime fallback present');
    }
  }
  // Validate every existing ancestor even in a clean profile with no manifest.
  // The app installer writes below this directory before provenance can be checked.
  const managedRoot = path.join(data.userData, 'data/runtimes/opencode');
  await createProfileDirectory(managedRoot, data.userData);
  const managedManifest = path.join(managedRoot, 'current.json');
  if (existsSync(managedManifest)) {
    assert(
      containedPath(await realpath(managedManifest), await realpath(data.userData)),
      'Managed manifest escapes profile'
    );
    const managed = JSON.parse(await readFile(managedManifest, 'utf8'));
    assert.equal(managed.schemaVersion, 1);
    assert(
      managed.integrity && managed.platformPackage !== 'diagnostics-fixture',
      'Fixture manifest refused'
    );
    assert(
      containedPath(
        await realpath(managed.binaryPath),
        await realpath(path.join(data.userData, 'data/runtimes/opencode'))
      ),
      'Managed OpenCode escapes disposable runtime root'
    );
  }
  return env;
}

export function packagedTarget(targets, renderer, ownershipVerified, paths = path) {
  assert.equal(
    ownershipVerified,
    true,
    'PID/birth/port verification required before file renderer'
  );
  const matches = targets.filter((entry) => {
    if (entry.type !== 'page') return false;
    try {
      const url = new URL(entry.url);
      if (url.protocol !== 'file:' || url.hostname || url.search) return false;
      let filename = decodeURIComponent(url.pathname);
      if (paths === path.win32) filename = filename.replace(/^\//, '');
      return paths.normalize(filename).toLowerCase() === paths.normalize(renderer).toLowerCase();
    } catch {
      return false;
    }
  });
  assert.equal(matches.length, 1, 'Expected exactly one packaged renderer entrypoint');
  return matches[0];
}

export async function runtimeProvenance(status, data, role) {
  assert(status?.binaryPath, `${role} discovery returned no binary`);
  const binary = await fingerprint(status.binaryPath);
  if (role === 'orchestrator') {
    assert.equal(
      binary.path.toLowerCase(),
      data.artifact.orchestrator.path.toLowerCase(),
      'Non-bundled orchestrator refused'
    );
    assert.equal(binary.sha256, data.artifact.orchestrator.sha256, 'Bundled runtime changed');
    if (data.artifact.candidate)
      await verifyCandidatePayload(path.dirname(binary.path), data.artifact.candidate, {
        packaged: true,
      });
  } else {
    assert.equal(status.source, 'app-managed', 'Installed developer/PATH OpenCode refused');
    const managedRoot = await realpath(path.join(data.userData, 'data/runtimes/opencode'));
    assert(
      containedPath(managedRoot, await realpath(data.userData)),
      'Managed runtime root escapes profile'
    );
    assert(
      containedPath(binary.path, managedRoot) && /\.exe$/i.test(binary.path),
      'OpenCode must be installed by the app inside the disposable profile'
    );
  }
  return {
    ...binary,
    version: status.version ?? status.installedVersion ?? null,
    source: status.source ?? 'bundled',
  };
}

// Only call after runtimeProvenance has verified the selected bundled file.
// Return evidence even on failure so the caller persists it before asserting.
export function probeOrchestratorVersion(
  binaryPath,
  { env, cwd, timeout = 10000 },
  execute = execFile
) {
  assert(timeout > 0 && timeout <= 10000);
  const startedAt = new Date().toISOString();
  const started = performance.now();
  return new Promise((resolve) => {
    execute(
      binaryPath,
      ['--version'],
      {
        env,
        cwd,
        timeout,
        killSignal: 'SIGKILL',
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) =>
        resolve({
          binaryPath,
          args: ['--version'],
          startedAt,
          durationMs: performance.now() - started,
          timeoutMs: timeout,
          exitCode: error ? (Number.isInteger(error.code) ? error.code : null) : 0,
          signal: error?.signal ?? null,
          timedOut: Boolean(error?.killed && error?.signal === 'SIGKILL'),
          error: error ? String(error) : null,
          stdout,
          stderr,
          passed: !error && Boolean(stdout.trim()),
        })
    );
  });
}

// Ownership is established before ordering; executable names alone grant no authority.
export function packagedStopOrder(owned, executable) {
  const main = owned.filter(
    (entry) =>
      entry.parent === owned[0]?.pid && entry.executable?.toLowerCase() === executable.toLowerCase()
  );
  assert(main.length <= 1, 'Ambiguous packaged main identity');
  return [...main, ...owned.filter((entry) => entry !== main[0]).reverse()];
}

// Diagnostic history only. Never pass this set to cleanup or ownership checks.
export function retainPackagedLineage(previous = [], proven = [], at = Date.now()) {
  const records = previous.slice(0, 500).map((entry) => ({ ...entry }));
  let truncated = previous.length > 500;
  for (const entry of proven) {
    const prior = records.find((p) => p.pid === entry.pid && p.birth === entry.birth);
    if (prior) {
      prior.lastSeen = at;
      continue;
    }
    if (records.length === 500) {
      truncated = true;
      continue;
    }
    const parent = proven.find((p) => p.pid === entry.parent);
    records.push({
      pid: entry.pid,
      parent: entry.parent,
      birth: entry.birth,
      executable: entry.executable ?? null,
      firstSeen: at,
      lastSeen: at,
      parentBirth: parent?.birth ?? null,
    });
  }
  return { records, truncated };
}

export function packagedOrphanObservation(history, snapshot) {
  const census = snapshot.slice(0, 10000).map((p) => ({
    pid: p.pid,
    parent: p.parent,
    birth: p.birth,
    executable: p.executable ?? null,
  }));
  const candidates = census.flatMap((child) => {
    if (history.some((p) => p.pid === child.pid && p.birth === child.birth)) return [];
    const parents = history.filter(
      (p) => p.pid === child.parent && Date.parse(p.birth) <= Date.parse(child.birth)
    );
    if (!parents.length) return [];
    const currentParent = census.find((p) => p.pid === child.parent);
    return [
      {
        ...child,
        observationOnly: true,
        signalAuthorized: false,
        historicalParents: parents.map((p) => ({ pid: p.pid, birth: p.birth })),
        currentParent: currentParent ?? null,
        relation:
          parents.length !== 1 || (currentParent && currentParent.birth !== parents[0].birth)
            ? 'ambiguous-parent-identity'
            : currentParent
              ? 'historical-parent-present'
              : 'historical-parent-absent',
      },
    ];
  });
  return {
    observationOnly: true,
    signalAuthorized: false,
    census,
    censusTruncated: snapshot.length > 10000,
    candidates: candidates.slice(0, 500),
    candidatesTruncated: candidates.length > 500,
  };
}

export function packagedDrainSnapshot(identities, snapshot, listenerPids) {
  assert(identities.every((entry) => Number.isSafeInteger(entry.pid) && entry.pid > 0 &&
    typeof entry.birth === 'string' && Number.isFinite(Date.parse(entry.birth))),
  'Invalid captured process identity');
  assert(snapshot.every((current) => !identities.some((entry) => entry.pid === current.pid) ||
    typeof current.birth === 'string' && Number.isFinite(Date.parse(current.birth))),
  'Captured process birth unavailable');
  const ownedRemaining = identities.filter((entry) =>
    snapshot.some((current) => current.pid === entry.pid && current.birth === entry.birth)
  );
  return {
    ownedRemaining,
    listenerPids,
    drained: ownedRemaining.length === 0 && listenerPids.length === 0,
  };
}

// Acknowledgement is diagnostic only; the caller must still prove OS/socket drain.
export async function closePackagedBrowser({
  assertOwnership,
  readVersion,
  connect,
  timeoutMs = 5000,
  receipt,
}) {
  await assertOwnership();
  const version = await readVersion();
  const endpoint = new URL(version.webSocketDebuggerUrl);
  assert(
    endpoint.protocol === 'ws:' &&
      endpoint.port === '9222' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) &&
      !endpoint.username &&
      !endpoint.password &&
      endpoint.pathname.startsWith('/devtools/browser/'),
    'Unexpected packaged browser CDP endpoint'
  );
  await assertOwnership();
  if (receipt) receipt.endpoint = endpoint.href;
  const ws = connect(endpoint);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => finish(new Error('Packaged Browser.close timed out')),
        timeoutMs
      );
      let sent = false;
      let finished = false;
      const finish = (error, outcome) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(outcome);
      };
      ws.once('error', (error) => {
        if (receipt) receipt.socketError = true;
        finish(error);
      });
      ws.once('close', () => {
        if (receipt) receipt.socketClosed = { at: Date.now(), afterSend: sent };
        finish(sent ? null : new Error('CDP closed before Browser.close'), 'socket-closed');
      });
      ws.on('message', (raw) => {
        try {
          const response = JSON.parse(String(raw));
          if (response.id === 1) {
            if (receipt) receipt.ack = { at: Date.now(), id: 1, error: Boolean(response.error) };
            finish(response.error ? new Error(response.error.message) : null, 'acknowledged');
          }
        } catch (error) {
          finish(error);
        }
      });
      ws.once('open', async () => {
        try {
          await assertOwnership();
          if (finished) return;
          if (ws.readyState !== 1) throw new Error('CDP closed during ownership check');
          ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
          sent = true;
          if (receipt) receipt.command = { at: Date.now(), id: 1, method: 'Browser.close' };
        } catch (error) {
          finish(error);
        }
      });
    });
  } finally {
    ws.terminate();
  }
}

// Metadata-only TEST observation; never opens executable bytes or changes installer state.
/** Observe the actual staging layout; ordinary install() may select either generation. */
export async function installerStagingExecutables(name, metadata) {
  const candidates = await Promise.all(
    [
      ['v1', `${name}/opencode.exe`],
      ['v2', `${name}/bin/opencode.exe`],
    ].map(async ([generation, relative]) => ({
      generation,
      relative,
      metadata: await metadata(relative),
    }))
  );
  for (const candidate of candidates)
    assert(
      candidate.metadata.state === 'missing' || candidate.metadata.kind === 'file',
      'Installer leaf is not regular'
    );
  const present = candidates.filter((candidate) => candidate.metadata.state === 'present');
  assert(present.length <= 1, 'Installer staging generation is ambiguous');
  return {
    generation: present[0]?.generation ?? 'unknown',
    executableRelative: present[0]?.relative ?? null,
    executable: present[0]?.metadata ?? { state: 'missing' },
    candidates,
  };
}

export async function installerPublicationSnapshot(data) {
  assert.equal(process.platform, 'win32');
  assert(containedPath(data.userData, data.root));
  const sandbox = await lstat(data.root);
  assert(sandbox.isDirectory() && !sandbox.isSymbolicLink(), 'Installer sandbox symlink refused');
  const manifestPath = path.join(data.root, 'manifest.json');
  const manifestLeaf = await lstat(manifestPath);
  assert(
    manifestLeaf.isFile() && !manifestLeaf.isSymbolicLink(),
    'Installer manifest must be regular'
  );
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(manifest.artifact.app.path, data.artifact.app.path);
  const snapshot = processes();
  const owned = ownedTree(snapshot, manifest.launcher);
  const candidates = (manifest.observedProcesses ?? []).filter(
    (p) =>
      p.parent === manifest.launcher.pid &&
      p.executable?.toLowerCase() === data.artifact.app.path.toLowerCase()
  );
  assert.equal(candidates.length, 1, 'Actual owned app identity unavailable or ambiguous');
  const app = candidates[0];
  const live = owned.find((p) => p.pid === app.pid);
  sameIdentity(app, live);
  assert.equal(live.executable?.toLowerCase(), app.executable.toLowerCase());
  const runtime = path.join(data.userData, 'data/runtimes/opencode');
  const metadata = async (relative) => {
    const parts = relative ? relative.split('/') : [];
    let file = data.userData,
      leaf;
    for (const part of ['', 'data', 'runtimes', 'opencode', ...parts]) {
      if (part) file = path.join(file, part);
      try {
        leaf = await lstat(file);
      } catch (error) {
        if (error.code === 'ENOENT') return { state: 'missing' };
        throw error;
      }
      assert(!leaf.isSymbolicLink(), 'Installer diagnostic symlink refused');
      if (file !== path.join(runtime, relative))
        assert(leaf.isDirectory(), 'Installer ancestor is not a directory');
    }
    return {
      state: 'present',
      kind: leaf.isDirectory() ? 'directory' : leaf.isFile() ? 'file' : 'other',
      size: leaf.size,
      mtimeMs: leaf.mtimeMs,
      birthtimeMs: leaf.birthtimeMs,
      dev: leaf.dev,
      ino: leaf.ino,
    };
  };
  const runtimeMetadata = await metadata('');
  const names = runtimeMetadata.state === 'missing' ? [] : await readdir(runtime);
  assert(names.length <= 128, 'Installer namespace diagnostic bound exceeded');
  const prefix = new RegExp(
    `^installing-${app.pid}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`,
    'i'
  );
  const staging = [];
  const exactExecutables = new Set();
  for (const name of names.filter((name) => prefix.test(name))) {
    const directory = await metadata(name);
    assert(directory.kind === 'directory', 'Installer staging is not a directory');
    const executables = await installerStagingExecutables(name, metadata);
    staging.push({ name, directory, ...executables });
    for (const candidate of executables.candidates)
      exactExecutables.add(path.join(runtime, candidate.relative).toLowerCase());
  }
  // The default generation and V2 UUID destination are not known before selection.
  // Never report a hardcoded V1 package path as the actual installer target.
  const targetEvidence = { state: 'selection-not-assumed' };
  const current = await metadata('current.json');
  assert(current.state === 'missing' || current.kind === 'file');
  const matching = snapshot.filter(
    (p) =>
      owned.some((o) => o.pid === p.pid && o.birth === p.birth) ||
      exactExecutables.has(p.executable?.toLowerCase())
  );
  return {
    at: Date.now(),
    app: { pid: app.pid, parent: app.parent, birth: app.birth, executable: app.executable },
    runtime: runtimeMetadata,
    staging,
    target: targetEvidence,
    current,
    rejectedStagingNames: names.filter(
      (name) => name.startsWith('installing-') && !prefix.test(name)
    ).length,
    processes: matching.slice(0, 100).map((p) => ({
      pid: p.pid,
      parent: p.parent,
      birth: p.birth,
      executable: p.executable ?? null,
    })),
    processOverflow: matching.length > 100,
    holder: 'unknown; census is not an open-handle query',
  };
}
