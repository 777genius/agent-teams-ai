// Exercise the npm compatibility patch with genuine installed package bytes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  applyBackport,
  BACKPORTS,
  COMPATIBILITY,
  installedBackportPackages,
  verifyBackport,
} from '../../scripts/ci/transitive-security.ts';
// Keep the existing JavaScript audit helper behind its checked report contract.
const { assessAuditReport } = (await import(
  new URL('../../scripts/ci/audit-dependencies.mjs', import.meta.url).href
)) as {
  assessAuditReport(report: object, options: { backported: string[] }): { blocked: string[] };
};

const name = '@mapbox/node-pre-gyp';
const repository = fileURLToPath(new URL('../..', import.meta.url));
const landing = join(repository, 'landing');
const spec = (() => {
  const found = COMPATIBILITY.find((entry) => entry.name === name);
  assert.ok(found, 'the exact npm compatibility specification must exist');
  return found;
})();
const hash = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

// Each test copies one installed npm package and removes only its own directory.
function withPackage(run: (root: string) => void): void {
  const installed = installedBackportPackages(name, landing, { npm: true })[0];
  assert.ok(installed, 'npm ci must install node-pre-gyp before this test');
  const directory = mkdtempSync(join(tmpdir(), 'TEST-npm-tar-custody-'));
  const root = join(directory, 'node-pre-gyp');
  try {
    cpSync(installed, root, { recursive: true });
    // The scoped package lives under npm's node_modules/@mapbox directory.
    symlinkSync(
      resolve(installed, '../..'),
      join(directory, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    const firstFile = spec.files[0];
    assert.ok(firstFile, 'the compatibility patch must pin runtime files');
    const source = readFileSync(join(root, firstFile.path));
    if (hash(source) === firstFile.patched) {
      const reverse = spawnSync('git', ['apply', '--reverse', join(repository, spec.patch)], {
        cwd: root,
        encoding: 'utf8',
      });
      assert.equal(reverse.status, 0, reverse.stderr);
    }
    for (const file of spec.files)
      assert.equal(hash(readFileSync(join(root, file.path))), file.original);
    return run(root);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test(
  'npm repairs tar 8 consumers, verifies real archive paths and remains idempotent',
  { timeout: 30000 },
  () => {
    withPackage((root) => {
      assert.throws(() => verifyBackport(name, root), /Missing or unexpected/);
      const baseline = spawnSync(
        process.execPath,
        [join(repository, 'scripts/ci/transitive-security.ts'), '--probe', name, root],
        { encoding: 'utf8', timeout: 10000 }
      );
      assert.notEqual(
        baseline.status,
        0,
        'unpatched streaming API must fail the same behavioral probe'
      );
      assert.equal(applyBackport(name, root), true);
      verifyBackport(name, root);
      assert.equal(applyBackport(name, root), false);
    });
  }
);

test('unknown runtime bytes refuse before any other file is changed', () => {
  withPackage((root) => {
    writeFileSync(join(root, 'lib/testpackage.js'), 'unknown source');
    const before = spec.files.map((file) => readFileSync(join(root, file.path)));
    assert.throws(() => applyBackport(name, root), /Unexpected/);
    spec.files.forEach((file, index) =>
      assert.deepEqual(readFileSync(join(root, file.path)), before[index])
    );
  });
});

test('unknown package versions refuse and compatibility grants no audit exception', () => {
  withPackage((root) => {
    const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    writeFileSync(join(root, 'package.json'), JSON.stringify({ ...metadata, version: '99.0.0' }));
    assert.throws(() => applyBackport(name, root), /Unsupported/);
  });
  assert.equal(
    BACKPORTS.some((entry) => entry.name === name),
    false
  );
  assert.equal(Object.hasOwn(spec, 'advisory'), false);
  const report = {
    advisories: {
      1: {
        severity: 'high',
        module_name: name,
        url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
        findings: [{ version: '2.0.3' }],
      },
    },
    metadata: { vulnerabilities: { high: 1, critical: 0 } },
  };
  assert.deepEqual(assessAuditReport(report, { backported: [name] }).blocked, ['1']);
});
