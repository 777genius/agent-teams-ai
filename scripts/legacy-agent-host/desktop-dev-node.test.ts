import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { desktopDevEnvironment, desktopDevNode } from './desktop-dev-node.ts';

test('dev Node is explicit and exactly pinned, and takes precedence in app PATH', () => {
  if (process.versions.node === '26.15.1') assert.equal(desktopDevNode(undefined), process.execPath);
  else assert.throws(() => desktopDevNode(undefined), /absolute Desktop dev Node/);
  assert.throws(() => desktopDevNode('relative/node'));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-desktop-dev-node-')));
  try {
    const wrong = join(dir, 'node');
    writeFileSync(wrong, '#!/bin/sh\necho v24.21.0\n', { mode: 0o700 });
    assert.throws(() => desktopDevNode(wrong), /exactly 26\.15\.1/);
    writeFileSync(wrong, '#!/bin/sh\necho v26.15.1\n', { mode: 0o700 });
    const selected = desktopDevNode(wrong);
    assert.equal(desktopDevEnvironment({ PATH: '/host/bin:/usr/bin', HOME: dir }, dir, selected, '/TEST/pnpm.js').PATH,
      `${dir}/dev-bin:${dir}/bin:${dirname(selected)}:/host/bin:/usr/bin`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test('dev PATH keeps the selected native Codex alias ahead of sentinels', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-desktop-dev-node-')));
  try {
    const aliasBin = join(root, 'codex-source-bin'), bin = join(root, 'bin');
    for (const directory of [aliasBin, bin]) mkdirSync(directory);
    const native = join(root, 'codex-aarch64-apple-darwin');
    writeFileSync(native, '#!/bin/sh\nprintf "codex-cli 0.162.0\\n"\n', { mode: 0o700 });
    writeFileSync(join(bin, 'codex'), '#!/bin/sh\nprintf "0.162.0 (TEST sentinel)\\n"\n', { mode: 0o700 });
    symlinkSync(native, join(aliasBin, 'codex'));
    const node = realpathSync(process.execPath);
    const selected = desktopDevEnvironment(
      { PATH: [aliasBin, bin, '/usr/bin', '/bin'].join(':'), HOME: root },
      root, node, '/TEST/pnpm.js'
    );
    assert.deepEqual(selected.PATH.split(':'), [
      join(root, 'dev-bin'), aliasBin, bin, dirname(node), '/usr/bin', '/bin',
    ]);
    assert.equal(execFileSync('/bin/sh', ['-c', 'codex --version'], {
      env: selected, encoding: 'utf8',
    }).trim(), 'codex-cli 0.162.0');
    const unrelated = desktopDevEnvironment(
      { PATH: [join(root, 'unrelated'), bin, '/usr/bin'].join(':'), HOME: root },
      root, node, '/TEST/pnpm.js'
    );
    assert.equal(unrelated.PATH.split(':')[1], bin);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('installer PATH prefers only captured Codex A and preserves all other sentinels', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-desktop-dev-node-')));
  try {
    const nodeDir = join(root, 'node-toolchain'), bin = join(root, 'bin');
    const installerBin = join(root, 'TEST-codex-install/bin');
    for (const directory of [nodeDir, bin, installerBin]) mkdirSync(directory, { recursive: true });
    const node = join(nodeDir, 'node'), executable = join(installerBin, 'codex');
    const original = '#!/bin/sh\nprintf "0.162.0\\n"\n';
    const sentinel = '#!/bin/sh\nprintf "TEST sentinel\\n"\n';
    writeFileSync(node, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    writeFileSync(executable, original, { mode: 0o700 });
    for (const name of ['codex', 'claude']) writeFileSync(join(bin, name), sentinel, { mode: 0o700 });
    const pin = { path: executable, sha256: createHash('sha256').update(original).digest('hex') };
    const input = { PATH: `${installerBin}:${bin}:/usr/bin:/bin`, HOME: root };
    const selected = desktopDevEnvironment(input, root, node, '/TEST/pnpm.js', pin);
    assert.equal(selected.PATH, `${root}/dev-bin:${installerBin}:${bin}:${nodeDir}:/usr/bin:/bin`);
    const run = (name: string) => execFileSync('/bin/sh', ['-c', `${name} --version`],
      { env: { PATH: selected.PATH }, encoding: 'utf8' }).trim();
    writeFileSync(join(nodeDir, 'claude'), '#!/bin/sh\nexit 88\n', { mode: 0o700 });
    writeFileSync(join(nodeDir, 'codex'), '#!/bin/sh\nexit 88\n', { mode: 0o700 });
    assert.equal(run('codex'), '0.162.0');
    assert.equal(run('claude'), 'TEST sentinel');
    assert.equal(readFileSync(join(bin, 'codex'), 'utf8'), sentinel);
    assert.throws(() => desktopDevEnvironment({ ...input, PATH: `${bin}:${installerBin}:/usr/bin` },
      root, node, '/TEST/pnpm.js', pin), /original installer PATH required/);
    assert.throws(() => desktopDevEnvironment(input, root, node, '/TEST/pnpm.js',
      { ...pin, path: join(bin, 'codex') }), /only the captured installer Codex/);
    writeFileSync(executable, sentinel, { mode: 0o700 });
    assert.throws(() => desktopDevEnvironment(input, root, node, '/TEST/pnpm.js', pin));
    writeFileSync(executable, original, { mode: 0o700 });
    for (const name of ['node', 'claude']) {
      const extra = join(installerBin, name);
      writeFileSync(extra, sentinel, { mode: 0o700 });
      assert.throws(() => desktopDevEnvironment(input, root, node, '/TEST/pnpm.js', pin),
        /installer bin must contain only the captured Codex/);
      unlinkSync(extra);
    }
    const extraDev = join(root, 'dev-bin/claude');
    writeFileSync(extraDev, sentinel, { mode: 0o700 });
    assert.throws(() => desktopDevEnvironment(input, root, node, '/TEST/pnpm.js', pin),
      /private dev bin must contain only the pinned pnpm shim/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
