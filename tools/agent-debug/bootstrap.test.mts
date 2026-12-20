import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test(
  'first launch installs tools, reuses them, and fails closed on an unsafe install',
  { skip: process.platform === 'win32' },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'agent-debug-bootstrap-TEST-'));
    const tools = join(root, 'tools/agent-debug');
    const bin = join(root, 'bin');
    const log = join(root, 'events');
    await Promise.all([
      mkdir(tools, { recursive: true }),
      mkdir(bin, { recursive: true }),
      mkdir(join(root, 'scripts'), { recursive: true }),
      mkdir(join(root, 'node_modules/electron-vite/bin'), { recursive: true }),
    ]);
    await Promise.all([
      copyFile(
        fileURLToPath(new URL('./bootstrap.mts', import.meta.url)),
        join(tools, 'bootstrap.mts')
      ),
      copyFile(
        fileURLToPath(new URL('./runtime.mts', import.meta.url)),
        join(tools, 'runtime.mts')
      ),
      writeFile(join(root, 'node_modules/electron-vite/bin/electron-vite.js'), ''),
      writeFile(join(tools, 'package-lock.json'), '{"lockfileVersion":3}'),
      writeFile(
        join(root, 'scripts/dev-with-runtime.mjs'),
        `import { appendFileSync } from 'node:fs'; appendFileSync(process.env.TEST_EVENTS, 'app\\n');`
      ),
      writeFile(join(bin, 'npm'), '#!/bin/sh\nexec "$TEST_NODE" "$TEST_NPM" "$@"\n'),
      writeFile(
        join(root, 'fake-npm.cjs'),
        `
      const fs = require('node:fs'); const path = require('node:path');
      fs.appendFileSync(process.env.TEST_EVENTS, 'install\\n');
      if (process.env.TEST_INSTALL_FAIL) process.exit(37);
      for (const file of ['@playwright/mcp/cli.js', 'chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js', '@electron-stagewright/core/dist/cli.js', '@modelcontextprotocol/sdk/package.json']) {
        const target = path.join(process.cwd(), 'node_modules', file);
        fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, '');
      }
    `
      ),
    ]);
    await chmod(join(bin, 'npm'), 0o755);
    const env = {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
      TEST_NODE: process.execPath,
      TEST_NPM: join(root, 'fake-npm.cjs'),
      TEST_EVENTS: log,
    };
    const launch = (extra: Record<string, string> = {}) =>
      spawnSync(process.execPath, [join(tools, 'bootstrap.mts'), '--remoteDebuggingPort', '9222'], {
        cwd: root,
        env: { ...env, ...extra },
        encoding: 'utf8',
        timeout: 15000,
      });
    try {
      assert.equal(launch().status, 0);
      assert.equal(launch().status, 0);
      assert.equal(await readFile(log, 'utf8'), 'install\napp\napp\n');
      await writeFile(join(tools, 'package-lock.json'), '{"lockfileVersion":3,"changed":true}');
      assert.equal(launch().status, 0);
      await unlink(join(tools, 'node_modules/@playwright/mcp/cli.js'));
      assert.equal(launch().status, 0);
      assert.equal(await readFile(log, 'utf8'), 'install\napp\napp\ninstall\napp\ninstall\napp\n');
      await writeFile(join(tools, 'package-lock.json'), 'changed again');
      await writeFile(join(tools, '.install-lock'), 'another installation');
      assert.notEqual(launch().status, 0);
      await unlink(join(tools, '.install-lock'));
      assert.notEqual(launch({ TEST_INSTALL_FAIL: '1' }).status, 0);
      assert.equal(
        await readFile(log, 'utf8'),
        'install\napp\napp\ninstall\napp\ninstall\napp\ninstall\n'
      );
      assert.equal(launch().status, 0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);
