import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readlink, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Shared TEST environment for source preflight and packaged desktop. */
export async function prepareNativeDesktopEnvironment() {
  // Match the live proof wrapper's short Darwin root policy for nested sockets.
  const parent = process.platform === 'darwin' ? '/tmp' : os.tmpdir();
  const root = await realpath(await mkdtemp(path.join(parent, 'TEST-oc-')));
  const projectPath = path.join(root, 'TEST-project');
  const teamName = `test-opencode-${randomUUID()}`;
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'PATH',
    'Path',
    'PATHEXT',
    'SystemRoot',
    'WINDIR',
    'COMSPEC',
    'DISPLAY',
    'XAUTHORITY',
    'LANG',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const directories = {
    HOME: 'home',
    USERPROFILE: 'home',
    APPDATA: 'app-data',
    LOCALAPPDATA: 'local-data',
    XDG_CONFIG_HOME: 'config',
    XDG_DATA_HOME: 'data',
    XDG_CACHE_HOME: 'cache',
    XDG_STATE_HOME: 'state',
    XDG_RUNTIME_DIR: 'run',
    TMPDIR: 'tmp',
    TMP: 'tmp',
    TEMP: 'tmp',
    CLAUDE_CONFIG_DIR: 'claude-config',
    CLAUDE_MULTIMODEL_DATA_HOME: 'runtime-data',
    CLAUDE_MULTIMODEL_CACHE_HOME: 'runtime-cache',
    AGENT_TEAMS_ELECTRON_USER_DATA_DIR: 'user-data',
    AGENT_TEAMS_ELECTRON_CLAUDE_ROOT: 'claude',
  };
  for (const [key, relative] of Object.entries(directories)) env[key] = path.join(root, relative);
  await Promise.all(
    [...new Set(Object.values(env).filter((value) => value?.startsWith(root)))].map((directory) =>
      mkdir(directory!, { recursive: true, mode: 0o700 })
    )
  );
  // The plain V2 process has no private-ownership custody, so the TEST roots keep
  // the ACL they inherit from their temporary parent.
  await mkdir(projectPath, { mode: 0o700 });
  await writeFile(path.join(projectPath, '.opencode-e2e-test-project'), teamName + '\n', {
    mode: 0o600,
  });
  env.OPENCODE_DISABLE_AUTOUPDATE = '1';
  env.AGENT_TEAMS_ELECTRON_MOCK_KEYCHAIN = '1';
  return { root, projectPath, teamName, env };
}

interface InstalledPeerPin {
  path: string;
  sha256: string;
  device: string;
  inode: string;
  size: string;
}
interface CapturedPeerStatus {
  installed: boolean;
  state: string;
  nativeGeneration?: string;
  source?: string;
  sourceRevision?: string;
  version?: string;
  binaryPath?: string;
}
/** Read-only file half of the original default Host witness; this alone is not native qualification. */
export async function readPeerInstalledSelection(
  userData: string,
  pin: InstalledPeerPin,
  status: CapturedPeerStatus,
  expectedVersion = '1.19.4'
) {
  const root = await realpath(path.join(userData, 'agent-backend/host')),
    originals = new Map<string, { digest: string; stat: BigIntStats }>();
  const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  const read = async (file: string, expected?: string) => {
    assert(
      file.startsWith(root + path.sep) && (await realpath(file)) === file,
      'Original Host file cannot be redirected'
    );
    const before = await lstat(file, { bigint: true });
    assert(
      before.isFile() &&
        !before.isSymbolicLink() &&
        before.nlink === 1n &&
        before.size <= 8n * 1024n * 1024n
    );
    const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const bytes = Buffer.alloc(Number(before.size) + 1);
      let bytesRead = 0;
      while (bytesRead < bytes.length) {
        const chunk = await fd.read(bytes, bytesRead, bytes.length - bytesRead, bytesRead);
        if (!chunk.bytesRead) break;
        bytesRead += chunk.bytesRead;
      }
      assert.equal(BigInt(bytesRead), before.size, 'Complete bounded Host record required');
      for (const after of [await fd.stat({ bigint: true }), await lstat(file, { bigint: true })])
        for (const key of [
          'dev',
          'ino',
          'size',
          'uid',
          'mode',
          'nlink',
          'mtimeNs',
          'ctimeNs',
        ] as const)
          assert.equal(after[key], before[key]);
      const digest = hash(bytes.subarray(0, bytesRead));
      if (expected !== undefined)
        assert.equal(digest, expected, 'Original Host file digest changed');
      const original = originals.get(file);
      if (original) {
        assert.equal(digest, original.digest, 'Original Host file digest changed');
        for (const key of [
          'dev',
          'ino',
          'size',
          'uid',
          'mode',
          'nlink',
          'mtimeNs',
          'ctimeNs',
        ] as const)
          assert.equal(before[key], original.stat[key], 'Original Host file identity changed');
      } else originals.set(file, { digest, stat: before });
      return JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead))
      );
    } finally {
      await fd.close();
    }
  };
  assert(status.installed && status.state === 'ready' && status.nativeGeneration === 'v1');
  assert(['captured-host', 'app-managed'].includes(status.source ?? ''));
  assert.match(status.sourceRevision ?? '', /^[a-f0-9]{64}$/);
  if (status.version !== undefined) assert.equal(status.version, expectedVersion);
  if (status.binaryPath !== undefined) assert.equal(await realpath(status.binaryPath), pin.path);
  const pointer = await read(path.join(root, 'current-selection.json'));
  assert.equal(pointer.version, 1);
  const descriptor = await read(pointer.descriptor.path, pointer.descriptor.sha256);
  assert.equal(descriptor.owners.length, 1);
  const owner = descriptor.owners[0],
    ownerRef = { ownerId: owner.ownerId, revision: owner.revision },
    env = owner.profile.env;
  assert.deepEqual(descriptor.defaultOwner, ownerRef);
  const profile = await read(
    env.LEGACY_AGENT_HOST_PROFILE_PATH,
    env.LEGACY_AGENT_HOST_PROFILE_SHA256
  );
  for (const [key, value] of Object.entries({
    ...ownerRef,
    storageRoot: owner.storageRoot,
    profileId: owner.profile.profileId,
    nodeSha256: owner.profile.nodeSha256,
    hostEntrySha256: owner.profile.hostEntrySha256,
  }))
    assert.equal(profile.owner[key], value, 'Original Host owner changed');
  const grants = descriptor.management.filter(
    (row: { runtimeId: string; projectPath: string | null }) =>
      row.runtimeId === 'opencode' && row.projectPath === null
  );
  assert.equal(grants.length, 1);
  const grant = grants[0];
  assert.deepEqual(grant.owner, ownerRef);
  const management = profile.management.filter(
    (row: { provider: string; profileId: string; configRevision: string }) =>
      row.provider === 'opencode' &&
      row.profileId === grant.profileId &&
      row.configRevision === grant.configRevision
  );
  const templates = profile.runtime.providerTemplates.filter(
    (row: { provider: string }) => row.provider === 'opencode'
  );
  assert.equal(management.length, 1);
  assert.equal(templates.length, 1);
  for (const selected of [management[0], templates[0]]) {
    assert.deepEqual(
      selected.executable,
      { path: pin.path, sha256: pin.sha256 },
      'Original installed native pin changed'
    );
    assert.equal(selected.nativeGeneration ?? 'v1', 'v1');
  }
  assert.equal(
    templates[0].protocolRevision,
    expectedVersion,
    'Original installed V1 protocol changed'
  );
  assert.equal(
    management[0].protocolRevision,
    undefined,
    'Original V1 management protocol must be absent'
  );
  const { runtimeSourceFamilyAddress } =
    await import('../../packages/legacy-agent-host/dist/composition/runtimeSourceContracts.js');
  const { runtimeDigest } =
    await import('../../packages/legacy-agent-host/dist/runtime/identity.js');
  const { sourceId } = runtimeSourceFamilyAddress({
    version: 1,
    kind: 'desktop',
    owner: {
      ownerId: owner.ownerId,
      profileId: owner.profile.profileId,
      storageRoot: owner.storageRoot,
    },
    slot: {
      runtimeId: 'opencode',
      contextId: grant.contextId,
      projectPath: null,
      ...(grant.accountScoped ? { profileId: grant.profileId } : {}),
    },
  });
  let publication: string | null = null,
    absentIndex = false;
  const indexPath = path.join(owner.storageRoot, 'runtime-sources/index.json');
  try {
    const { digest, ...index } = await read(indexPath);
    assert.equal(digest, runtimeDigest(index));
    assert([1, 2].includes(index.schemaVersion));
    assert(
      Array.isArray(index.current) &&
        index.current.length <= 256 &&
        Array.isArray(index.records) &&
        index.records.length <= 1024
    );
    const active = index.current.filter((row: { sourceId: string }) => row.sourceId === sourceId);
    assert(active.length <= 1);
    if (active.length) {
      const rows = index.records.filter(
        (row: { revision: string; commandId: string }) =>
          row.revision === active[0].revision && row.commandId === active[0].commandId
      );
      assert.equal(rows.length, 1);
      const selected = rows[0];
      assert.equal(
        active[0].revision,
        status.sourceRevision,
        'Public source must be the current publication'
      );
      for (const [key, value] of Object.entries({
        targetId: sourceId,
        ownerId: owner.ownerId,
        ownerRevision: owner.revision,
        contextId: grant.contextId,
        projectPath: null,
        runtimeId: 'opencode',
        profileId: grant.profileId,
        configRevision: grant.configRevision,
      }))
        assert.equal(
          selected.grant[key],
          value,
          'Current source belongs to the original Host owner'
        );
      assert.deepEqual(
        selected.candidate.executable,
        management[0].executable,
        'Published source cannot replace the installed native pin'
      );
      if (selected.candidate.nativeCli) {
        assert.equal(selected.candidate.nativeCli.version, expectedVersion);
        assert.equal(selected.candidate.nativeCli.generation, 'v1');
        assert.deepEqual(selected.candidate.nativeCli.executable, management[0].executable);
      }
      publication = selected.revision;
    } else
      assert(
        !index.records.some(
          (row: { grant: { targetId: string } }) => row.grant.targetId === sourceId
        ),
        'Historical publication cannot replace a missing current pointer'
      );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    absentIndex = true;
  }
  const assertCurrent = async () => {
    for (const [file, original] of originals) await read(file, original.digest);
    if (absentIndex)
      await assert.rejects(
        lstat(indexPath),
        { code: 'ENOENT' },
        'Original absent source index cannot be replaced'
      );
    assert.equal(await realpath(pin.path), pin.path);
    const info = await lstat(pin.path, { bigint: true });
    assert(info.isFile());
    assert.deepEqual(
      { device: String(info.dev), inode: String(info.ino), size: String(info.size) },
      { device: pin.device, inode: pin.inode, size: pin.size }
    );
    const digest = createHash('sha256');
    for await (const bytes of createReadStream(pin.path)) digest.update(bytes);
    assert.equal(digest.digest('hex'), pin.sha256);
    const after = await lstat(pin.path, { bigint: true });
    for (const key of ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'] as const)
      assert.equal(after[key], info[key]);
  };
  await assertCurrent();
  return {
    owner,
    descriptorSha256: pointer.descriptor.sha256,
    sourceRevision: status.sourceRevision,
    version: templates[0].protocolRevision,
    publication,
    assertCurrent,
  };
}

/** Join the private selection to the actual existing Main/Host; no resolver, launch or repair is invoked. */
export async function capturePeerInstalledHost(
  userData: string,
  launcherPid: number,
  pin: InstalledPeerPin,
  status: CapturedPeerStatus,
  expectedVersion: string
) {
  const { readDesktopNativeHostProcesses } =
    await import('../legacy-agent-host/desktop-native-stop-fixture.ts');
  const { linuxProcessIdentity } =
    await import('../legacy-agent-host/desktop-retained-opencode-app.ts');
  const selected = await readPeerInstalledSelection(userData, pin, status, expectedVersion),
    profile = selected.owner.profile;
  const inputs = { node: profile.nodeExecutable, hostEntry: profile.hostEntry };
  const host = readDesktopNativeHostProcesses(inputs, launcherPid).host;
  const identity = (pid: number) => {
    const { state, ...value } = linuxProcessIdentity(pid);
    assert.notEqual(state, 'Z');
    return value;
  };
  const launcher = identity(launcherPid),
    main = identity(host.parentPid);
  assert.equal(main.group, launcherPid);
  assert.equal(path.basename(await readlink(`/proc/${main.pid}/exe`)), 'electron');
  assert.equal(await realpath(`/proc/${host.pid}/exe`), await realpath(inputs.node));
  for (const [file, sha] of [
    [inputs.node, profile.nodeSha256],
    [inputs.hostEntry, profile.hostEntrySha256],
  ]) {
    assert.equal(await realpath(file), file);
    const digest = createHash('sha256');
    for await (const bytes of createReadStream(file)) digest.update(bytes);
    assert.equal(digest.digest('hex'), sha);
  }
  const processEnv = await open(
    `/proc/${host.pid}/environ`,
    constants.O_RDONLY | constants.O_NOFOLLOW
  );
  try {
    const bytes = Buffer.alloc(256 * 1024 + 1),
      { bytesRead } = await processEnv.read(bytes, 0, bytes.length, 0);
    assert(bytesRead < bytes.length, 'Bounded original Host environment required');
    const fields = bytes.subarray(0, bytesRead).toString('utf8').split('\0');
    bytes.fill(0);
    for (const key of ['LEGACY_AGENT_HOST_PROFILE_PATH', 'LEGACY_AGENT_HOST_PROFILE_SHA256'])
      assert.deepEqual(
        fields.filter((row) => row.startsWith(key + '=')),
        [key + '=' + profile.env[key]],
        'Live Host must retain the selected profile'
      );
  } finally {
    await processEnv.close();
  }
  await selected.assertCurrent();
  assert.deepEqual(readDesktopNativeHostProcesses(inputs, launcherPid).host, host);
  assert.deepEqual(identity(main.pid), main);
  assert.deepEqual(identity(launcherPid), launcher);
  return {
    ownerId: selected.owner.ownerId,
    ownerRevision: selected.owner.revision,
    descriptorSha256: selected.descriptorSha256,
    profileSha256: profile.env.LEGACY_AGENT_HOST_PROFILE_SHA256,
    sourceRevision: selected.sourceRevision,
    publication: selected.publication,
    main,
    host,
    version: selected.version,
    native: pin,
  };
}

/** Remove only this retired TEST profile, including its immutable authority image directories. */
export async function removeDisposablePeerRoot(
  root: string,
  original: Pick<BigIntStats, 'dev' | 'ino' | 'uid'>,
  allowUnseal: boolean
): Promise<void> {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('POSIX disposable peer TEST cleanup required');
  const assertOriginalRoot = async () => {
    const current = await lstat(root, { bigint: true });
    if (
      !/^TEST-oc-[a-zA-Z0-9]{6}$/.test(path.basename(root)) ||
      !current.isDirectory() ||
      current.uid !== BigInt(uid) ||
      current.dev !== original.dev ||
      current.ino !== original.ino ||
      current.uid !== original.uid ||
      (await realpath(root)) !== root
    )
      throw new Error('Original disposable peer TEST root changed');
  };
  const repaired = new Set<string>();
  for (;;) {
    await assertOriginalRoot();
    try {
      await rm(root, { recursive: true, force: true });
      return;
    } catch (error) {
      if (
        !allowUnseal ||
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'EACCES' ||
        !('syscall' in error) ||
        (error.syscall !== 'unlink' && error.syscall !== 'rmdir') ||
        !('path' in error) ||
        typeof error.path !== 'string'
      )
        throw error;
      const relative = path.relative(root, error.path).split(path.sep);
      if (
        relative.length !== 9 ||
        relative[0] !== 'runtime-data' ||
        relative[1] !== 'opencode' ||
        relative[2] !== 'profiles' ||
        !/^scope-[a-f0-9]{64}$/.test(relative[3] ?? '') ||
        relative[4] !== 'host-authority' ||
        !/^[a-f0-9]{64}$/.test(relative[5] ?? '') ||
        relative[6] !== 'images' ||
        !/^[a-f0-9]{64}$/.test(relative[7] ?? '')
      )
        throw error;
      const image = path.dirname(error.path);
      if (repaired.size >= 64 || repaired.has(image) || (await realpath(image)) !== image)
        throw error;
      await assertOriginalRoot();
      const before = await lstat(image, { bigint: true });
      if (!before.isDirectory() || before.uid !== BigInt(uid) || (before.mode & 0o7777n) !== 0o500n)
        throw error;
      const fd = await open(
        image,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
      );
      try {
        const assertOriginalImage = async (mode: bigint) => {
          await assertOriginalRoot();
          const descriptor = await fd.stat({ bigint: true });
          const current = await lstat(image, { bigint: true });
          for (const value of [descriptor, current])
            if (
              !value.isDirectory() ||
              value.uid !== before.uid ||
              value.dev !== before.dev ||
              value.ino !== before.ino ||
              value.mode !== mode
            )
              throw error;
          if ((await realpath(image)) !== image) throw error;
          await assertOriginalRoot();
        };
        await assertOriginalImage(before.mode);
        await fd.chmod(0o700);
        await assertOriginalImage((before.mode & ~0o7777n) | 0o700n);
      } finally {
        await fd.close();
      }
      repaired.add(image);
    }
  }
}
