import assert from 'node:assert/strict';
import test from 'node:test';

import { capturedOpenCodeCliVersion } from '../dist/composition/capturedOpenCodeCliVersion.js';

const sha256 = 'a'.repeat(64);
const seed = (patch: Record<string, unknown> = {}) =>
  ({
    provider: 'opencode',
    accountBinding: 'default',
    executable: { path: '/opt/opencode', sha256 },
    ...patch,
  }) as never;
const runtime = (...rows: Record<string, unknown>[]) =>
  ({
    providerTemplates: rows.map((row) => ({
      provider: 'opencode',
      accountBinding: 'default',
      executable: { path: '/opt/opencode', sha256 },
      protocolRevision: '1.19.4',
      ...row,
    })),
  }) as never;

test('the executable the selection really uses decides, not the seed when a record overrides it', () => {
  const other = { path: '/opt/other', sha256: 'b'.repeat(64) };
  assert.equal(capturedOpenCodeCliVersion(runtime({ executable: other }), seed(), other), '1.19.4');
  assert.equal(capturedOpenCodeCliVersion(runtime({}), seed(), other), undefined);
});

test('V1 seed without a published record or a record without a native CLI version reports the version qualified for its exact binary', () => {
  assert.equal(capturedOpenCodeCliVersion(runtime({}), seed()), '1.19.4');
});

test('another binary, account, generation or an ambiguous template never lends a version', () => {
  assert.equal(
    capturedOpenCodeCliVersion(runtime({ executable: { path: '/opt/other', sha256 } }), seed()),
    undefined
  );
  assert.equal(
    capturedOpenCodeCliVersion(
      runtime({ executable: { path: '/opt/opencode', sha256: 'b'.repeat(64) } }),
      seed()
    ),
    undefined
  );
  assert.equal(capturedOpenCodeCliVersion(runtime({ accountBinding: 'other' }), seed()), undefined);
  assert.equal(
    capturedOpenCodeCliVersion(runtime({}), seed({ nativeGeneration: 'v2' })),
    undefined
  );
  assert.equal(capturedOpenCodeCliVersion(runtime({ nativeGeneration: 'v2' }), seed()), undefined);
  assert.equal(capturedOpenCodeCliVersion(runtime({}, {}), seed()), undefined);
  assert.equal(capturedOpenCodeCliVersion(undefined, seed()), undefined);
  assert.equal(capturedOpenCodeCliVersion(runtime({}), seed({ provider: 'codex' })), undefined);
});
