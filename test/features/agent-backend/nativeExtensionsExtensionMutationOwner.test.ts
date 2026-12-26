// @vitest-environment node
import crypto from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { FileManagementCommandStore } from '../../../packages/legacy-agent-host/src/adapters/providers/FileManagementCommandStore';
import { ExtensionMutationOwner } from '../../../packages/legacy-agent-host/src/extensions/ExtensionMutationOwner';
import { storedExtensionCommandSchema } from '../../../packages/legacy-agent-host/src/extensions/extensionRecords';
import { managementDigest } from '../../../packages/legacy-agent-host/src/management/identity';
import { ManagementResourceFence } from '../../../packages/legacy-agent-host/src/management/ManagementResourceFence';

import type { StoredExtensionCommand } from '../../../packages/legacy-agent-host/src/extensions/extensionRecords';
import type {
  ManagementCommandStore,
  ManagementTarget,
  StoredManagementCommand,
} from '../../../packages/legacy-agent-host/src/management/commandRecords';

const roots: string[] = [];
afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
});
const targetId = 'a'.repeat(64);
const target: ManagementTarget = {
  profileId: 'TEST-profile',
  configRevision: 'TEST-revision',
  selectionDigest: 'b'.repeat(64),
  resourceId: 'c'.repeat(64),
};
const command = {
  action: 'mcp.install',
  scope: 'global',
  serverName: 'TEST-server',
  installSpec: { type: 'http', url: 'https://TEST.invalid/mcp', transportType: 'http' },
  envValues: { TEST_TOKEN: 'TEST-journal-secret' },
  headers: [{ key: 'Authorization', value: 'Bearer TEST-header-secret' }],
};
const input = {
  profileId: target.profileId,
  configRevision: target.configRevision,
  targetId,
  panel: 'mcp',
  scope: 'global',
  commandId: 'TEST-original-command',
  command,
};
const query = {
  profileId: input.profileId,
  configRevision: input.configRevision,
  targetId,
  panel: 'mcp',
  scope: 'global',
  commandId: input.commandId,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-extension-command-store-')));
  roots.push(root);
  const store = new FileManagementCommandStore(root),
    result = deferred<{ ok: boolean; settled: boolean }>(),
    started = deferred<void>();
  let current = true;
  const perform = vi.fn(async () => {
    expect(store.read(input.commandId)).toMatchObject({
      phase: 'claimed',
      resourceHeld: true,
      kind: 'extension.mutation',
    });
    started.resolve();
    return result.promise;
  });
  const owner = (selected: ManagementCommandStore = store) =>
    new ExtensionMutationOwner({
      store: selected,
      fence: new ManagementResourceFence(selected.list()),
      assertCurrent: () => {
        if (!current) throw new Error('TEST owner revoked');
      },
      select: (choice) => {
        if (
          choice.profileId !== target.profileId ||
          choice.configRevision !== target.configRevision ||
          choice.targetId !== targetId
        )
          throw new Error('TEST foreign selection');
        return { ...target };
      },
      perform,
    });
  return {
    root,
    store,
    result,
    started: started.promise,
    perform,
    owner: owner(),
    reopen: () => owner(new FileManagementCommandStore(root)),
    create: owner,
    revoke: () => {
      current = false;
    },
  };
}
it('durably admits before the first effect, never journals credentials, and replays only the original completed command', async () => {
  const f = fixture();
  const pending = f.owner.execute(input);
  await f.started;
  expect(f.perform).toHaveBeenCalledTimes(1);
  expect(f.owner.lookup(query)).toMatchObject({ commandId: input.commandId, phase: 'held' });
  const path = join(
    f.root,
    'management-commands',
    readdirSync(join(f.root, 'management-commands'))[0]!
  );
  const saved = readFileSync(path, 'utf8');
  const proof = JSON.parse(saved);
  expect(proof.fingerprintKdf).toEqual({
    version: 1,
    salt: expect.stringMatching(/^[a-f0-9]{32}$/u),
  });
  expect(proof.intentFingerprintKdf).toEqual({
    version: 1,
    salt: expect.stringMatching(/^[a-f0-9]{32}$/u),
  });
  expect(proof.fingerprintKdf.salt).not.toBe(proof.intentFingerprintKdf.salt);
  expect(proof.fingerprint).not.toBe(managementDigest(input));
  expect(proof.intentDigest).not.toBe(
    managementDigest({ targetId, panel: input.panel, scope: input.scope, command })
  );
  expect(saved).not.toContain('TEST-journal-secret');
  expect(saved).not.toContain('TEST-header-secret');
  expect(saved).not.toContain('TEST.invalid');
  f.result.resolve({ ok: true, settled: true });
  expect(await pending).toMatchObject({ phase: 'completed' });
  expect(await f.owner.execute(input)).toMatchObject({
    commandId: input.commandId,
    phase: 'completed',
  });
  expect(f.perform).toHaveBeenCalledTimes(1);
});
it('cold recovery finds the exact unresolved intent and cannot replace its command or dispatch again', async () => {
  const f = fixture();
  const first = f.owner.execute(input);
  await f.started;
  const cold = f.reopen();
  expect(
    await cold.pending({
      profileId: input.profileId,
      configRevision: input.configRevision,
      targetId,
      panel: 'mcp',
      scope: 'global',
      command,
    })
  ).toMatchObject({ commandId: input.commandId, phase: 'held' });
  expect(await cold.execute({ ...input, commandId: 'TEST-replacement-forbidden' })).toMatchObject({
    commandId: input.commandId,
    phase: 'held',
  });
  expect(f.perform).toHaveBeenCalledTimes(1);
  expect(f.store.read('TEST-replacement-forbidden')).toBeUndefined();
  f.result.resolve({ ok: false, settled: false });
  await first;
});
it('cannot change an original command payload, owner, target or explicit scope', async () => {
  const f = fixture();
  const first = f.owner.execute(input);
  await f.started;
  await expect(
    f.owner.execute({ ...input, command: { ...command, scope: 'user' } })
  ).rejects.toThrow();
  await expect(f.owner.execute({ ...input, targetId: 'd'.repeat(64) })).rejects.toThrow();
  await expect(f.owner.execute({ ...input, configRevision: 'TEST-substituted' })).rejects.toThrow();
  await expect(
    f.owner.execute({
      ...input,
      command: { ...command, envValues: { TEST_TOKEN: 'TEST-changed-secret' } },
    })
  ).rejects.toThrow();
  expect(f.perform).toHaveBeenCalledTimes(1);
  f.result.resolve({ ok: false, settled: true });
  await first;
});
it('late success after original authority revocation cannot overwrite the durable held claim', async () => {
  const f = fixture();
  const first = f.owner.execute(input);
  await f.started;
  f.revoke();
  f.result.resolve({ ok: true, settled: true });
  expect(await first).toMatchObject({ commandId: input.commandId, phase: 'held' });
  expect(new FileManagementCommandStore(f.root).read(input.commandId)).toMatchObject({
    phase: 'claimed',
    resourceHeld: true,
  });
  expect(f.perform).toHaveBeenCalledTimes(1);
});
it('a lost final publication retains the original released-but-unconfirmed intent without retrying it', async () => {
  const f = fixture();
  const store: ManagementCommandStore = {
    read: (id) => f.store.read(id),
    list: () => f.store.list(),
    write(row: StoredManagementCommand) {
      if (row.kind === 'extension.mutation' && row.phase === 'completed')
        throw new Error('TEST lost final acknowledgement');
      f.store.write(row);
    },
  };
  const owner = f.create(store);
  const first = owner.execute(input);
  f.result.resolve({ ok: true, settled: true });
  expect(await first).toMatchObject({ phase: 'held' });
  const cold = f.reopen();
  expect(await cold.execute({ ...input, commandId: 'TEST-never-retry' })).toMatchObject({
    commandId: input.commandId,
    phase: 'held',
  });
  expect(f.perform).toHaveBeenCalledTimes(1);
  expect(f.store.read('TEST-never-retry')).toBeUndefined();
});

it('a known failed exit admits only an explicit new request, while UNKNOWN blocks changed replacement intent', async () => {
  const f = fixture();
  const known = new ExtensionMutationOwner({
    store: f.store,
    assertCurrent: () => {},
    select: () => target,
    perform: async () => ({ ok: false, settled: true, completed: true }),
  });
  expect(await known.execute(input)).toMatchObject({ phase: 'failed' });
  expect(await known.execute({ ...input, commandId: 'TEST-explicit-retry' })).toMatchObject({
    phase: 'failed',
  });
  expect([...f.store.list()]).toHaveLength(2);
  const records = [...f.store.list()].map((row) => storedExtensionCommandSchema.parse(row));
  expect(records[0]!.intentFingerprintKdf?.salt).not.toBe(records[1]!.intentFingerprintKdf?.salt);
  expect(records[0]!.intentDigest).not.toBe(records[1]!.intentDigest);
  const g = fixture();
  const first = g.owner.execute(input);
  g.result.resolve({ ok: false, settled: true });
  await first;
  await expect(
    g.reopen().execute({
      ...input,
      commandId: 'TEST-changed-replacement',
      command: { ...command, serverName: 'TEST-other-server' },
    })
  ).rejects.toThrow();
  expect(g.store.read('TEST-changed-replacement')).toBeUndefined();
  expect(g.perform).toHaveBeenCalledOnce();
});

function legacyRow(): StoredExtensionCommand {
  return {
    schemaVersion: 1,
    ...target,
    providerId: 'anthropic',
    commandId: input.commandId,
    fingerprint: managementDigest(input),
    kind: 'extension.mutation',
    targetId,
    intentDigest: managementDigest({ targetId, panel: input.panel, scope: input.scope, command }),
    action: 'mcp.install',
    scope: 'global',
    phase: 'held',
    resourceHeld: true,
  };
}

it('holds markerless install material without skipping the retained intent or claiming a replacement', async () => {
  const f = fixture();
  const row = legacyRow();
  f.store.write(row);
  const path = join(
    f.root,
    'management-commands',
    readdirSync(join(f.root, 'management-commands'))[0]!
  );
  const before = readFileSync(path, 'utf8');
  const cold = f.reopen();
  const derive = vi.spyOn(crypto, 'scrypt').mockImplementation(() => {
    throw new Error('TEST legacy comparison must not derive a new fingerprint');
  });
  syncBuiltinESMExports();
  try {
    expect(cold.lookup(query)).toMatchObject({ commandId: input.commandId, phase: 'held' });
    await expect(cold.execute(input)).rejects.toMatchObject({ code: 'held' });
    await expect(
      cold.pending({
        profileId: input.profileId,
        configRevision: input.configRevision,
        targetId,
        panel: 'mcp',
        scope: 'global',
        command,
      })
    ).rejects.toMatchObject({ code: 'held' });
    await expect(cold.execute({ ...input, commandId: 'TEST-no-new-install' }))
      .rejects.toMatchObject({ code: 'held' });
    expect(f.store.read('TEST-no-new-install')).toBeUndefined();
    await expect(
      cold.execute({
        ...input,
        command: { ...command, headers: [{ key: 'Authorization', value: 'TEST changed' }] },
      })
    ).rejects.toMatchObject({ code: 'held' });
    expect(derive).not.toHaveBeenCalled();
    expect(f.perform).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toBe(before);
    await cold.close();
  } finally {
    derive.mockRestore();
    syncBuiltinESMExports();
  }
});

it.each([
  { action: 'mcp.uninstall', scope: 'global', serverName: 'TEST-server' },
  { action: 'plugin.install', scope: 'user', qualifiedName: 'TEST-plugin@TEST-market' },
  { action: 'plugin.uninstall', scope: 'user', qualifiedName: 'TEST-plugin@TEST-market' },
] as const)(
  'retains the original public $action identity without accepting a secret install',
  async (command) => {
    const f = fixture();
    const panel = command.action.startsWith('plugin.') ? 'plugins' : 'mcp';
    const publicInput = { ...input, panel, scope: command.scope, command };
    const pending = {
      profileId: input.profileId,
      configRevision: input.configRevision,
      targetId,
      panel,
      scope: command.scope,
      command,
    };
    f.store.write({
      ...legacyRow(),
      action: command.action,
      scope: command.scope,
      fingerprint: managementDigest(publicInput),
      intentDigest: managementDigest({ targetId, panel, scope: command.scope, command }),
    });
    const path = join(
      f.root,
      'management-commands',
      readdirSync(join(f.root, 'management-commands'))[0]!
    );
    const before = readFileSync(path, 'utf8'), cold = f.reopen();
    const derive = vi.spyOn(crypto, 'scrypt').mockImplementation(() => {
      throw new Error('TEST public comparison must not derive a secret fingerprint');
    });
    syncBuiltinESMExports();
    try {
      expect(await cold.execute(publicInput)).toMatchObject({ commandId: input.commandId, phase: 'held' });
      expect(await cold.pending(pending)).toMatchObject({ commandId: input.commandId, phase: 'held' });
      await expect(cold.execute(input)).rejects.toMatchObject({ code: 'conflict' });
      expect(derive).not.toHaveBeenCalled();
      expect(f.perform).not.toHaveBeenCalled();
      expect(readFileSync(path, 'utf8')).toBe(before);
      await cold.close();
    } finally {
      derive.mockRestore();
      syncBuiltinESMExports();
    }
  }
);

it.each([
  { fingerprintKdf: undefined },
  { intentFingerprintKdf: undefined },
  { fingerprintKdf: { version: 1, salt: 'a'.repeat(32) } },
  {
    fingerprintKdf: { version: 1, salt: 'a'.repeat(32) },
    intentFingerprintKdf: { version: 2, salt: 'b'.repeat(32) },
  },
])(
  'rejects malformed or partial fingerprint markers instead of selecting legacy comparison: %j',
  async (markers) => {
    const f = fixture();
    const malformed = { ...legacyRow(), ...markers } as StoredManagementCommand;
    expect(storedExtensionCommandSchema.safeParse(malformed).success).toBe(false);
    const owner = f.create({ read: () => malformed, list: () => [malformed], write: vi.fn() });
    await expect(owner.execute(input)).rejects.toThrow();
    expect(() => owner.lookup(query)).toThrow();
    expect(f.perform).not.toHaveBeenCalled();
    await owner.close();
  }
);

it.each(['abort', 'close'])(
  'waits for the actual KDF callback on %s, with no claim or effect and no parallel admission',
  async (mode) => {
    const f = fixture();
    const entered = deferred<void>();
    let callback: Parameters<typeof crypto.scrypt>[4] | undefined;
    let bytes: Buffer | undefined, salt: Buffer | undefined;
    const derive = vi
      .spyOn(crypto, 'scrypt')
      .mockImplementationOnce(
        (...[value, originalSalt, , , complete]: Parameters<typeof crypto.scrypt>) => {
          bytes = value as Buffer;
          salt = originalSalt as Buffer;
          callback = complete;
          entered.resolve();
        }
      );
    syncBuiltinESMExports();
    const abort = new AbortController();
    const operation = f.owner.execute(input, () => abort.signal.throwIfAborted());
    const outcome = operation.then(
      () => null,
      (error: unknown) => error
    );
    let closing: Promise<void> | undefined;
    try {
      await entered.promise;
      expect(bytes?.toString()).toContain('TEST-journal-secret');
      expect([...f.store.list()]).toHaveLength(0);
      expect(f.perform).not.toHaveBeenCalled();
      await expect(
        f.owner.execute({ ...input, commandId: 'TEST-concurrent' })
      ).rejects.toMatchObject({ code: 'busy' });
      if (mode === 'abort') abort.abort(new Error('TEST request aborted'));
      let closed = false;
      if (mode === 'close')
        closing = f.owner.close().then(() => {
          closed = true;
        });
      await Promise.resolve();
      expect(closed).toBe(false);
      expect(bytes?.some((value) => value !== 0)).toBe(true);
      const derived = Buffer.alloc(32, 0x61);
      callback!(null, derived);
      callback = undefined;
      const error = await outcome;
      expect(error).toBeInstanceOf(Error);
      if (mode === 'abort') expect(error).toMatchObject({ message: 'TEST request aborted' });
      else expect(error).toMatchObject({ code: 'held' });
      await closing;
      expect(bytes?.every((value) => value === 0)).toBe(true);
      expect(salt?.every((value) => value === 0)).toBe(true);
      expect(derived.every((value) => value === 0)).toBe(true);
      expect([...f.store.list()]).toHaveLength(0);
      expect(f.perform).not.toHaveBeenCalled();
      await f.owner.close();
    } finally {
      callback?.(new Error('TEST cleanup'), Buffer.alloc(32));
      await outcome;
      await closing;
      derive.mockRestore();
      syncBuiltinESMExports();
    }
  }
);

it('keeps a claim whose write published before throwing held through close without dispatching', async () => {
  const f = fixture();
  const owner = f.create({
    read: (id) => f.store.read(id),
    list: () => f.store.list(),
    write: (row) => {
      f.store.write(row);
      throw new Error('TEST claim acknowledgement lost');
    },
  });
  await expect(owner.execute(input)).rejects.toThrow('TEST claim acknowledgement lost');
  expect(f.store.read(input.commandId)).toMatchObject({ phase: 'claimed', resourceHeld: true });
  expect(f.perform).not.toHaveBeenCalled();
  await expect(owner.close()).rejects.toMatchObject({ code: 'held' });
});
