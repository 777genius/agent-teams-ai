/** Issue #1420 large Linux CLI inputs: an exact native binary and its optional discovery launcher. */
import assert from 'node:assert/strict';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileDigest } from './desktop-backend-fixture.ts';

export async function prepareOpenCode1420Inputs(
  releases: { versionA: string; digestA: string }, originalPath: string, v2: boolean,
) {
  const testNative = process.env.TEST_OPENCODE_1420_NATIVE;
  const discovery = process.env.TEST_OPENCODE_1420_DISCOVERY;
  assert.equal(Boolean(testNative), Boolean(discovery));
  const issue1420 = Boolean(testNative && discovery);
  assert.ok(!issue1420 || v2, 'large CLI proof requires the V2 fixture');
  const aPath = issue1420 ? await realpath(testNative!) : originalPath;
  const discoveryPath = issue1420 ? await realpath(discovery!) : undefined;
  const versionA = issue1420 ? '2.6.7' : releases.versionA;
  const digestA = issue1420 ? await fileDigest(aPath) : releases.digestA;
  const discoveryDigest = issue1420 && discoveryPath !== aPath ? await fileDigest(discoveryPath!) : digestA;
  if (issue1420) {
    assert.ok((await stat(aPath)).size > 256 * 1024 * 1024);
    assert.equal(basename(aPath), 'opencode');
    assert.equal(basename(discoveryPath!), 'opencode');
    if (discoveryPath !== aPath)
      assert.equal(await readFile(discoveryPath!, 'utf8'), `#!/bin/sh\nexec "${aPath}" "$@"\n`);
  }
  const pins = !issue1420 ? [] : [{ path: aPath, sha256: digestA },
    ...(discoveryPath !== aPath ? [{ path: discoveryPath!, sha256: discoveryDigest }] : [])];
  return { issue1420, aPath, discoveryPath, versionA, digestA, discoveryDigest, pins };
}
