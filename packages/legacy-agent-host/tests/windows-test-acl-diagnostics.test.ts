import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WindowsTestAclError } from './fixtures/windows-test-acl.ts';

const prefix = 'Private Windows TEST ACL qualification failed: ';

test('Windows TEST ACL diagnostics retain signed and unsigned 32-bit process exits as refusals', () => {
  for (const code of [0, 1, -2147483648, -1073741819, 2147483647, 3221225477, 4294967295]) {
    const error = WindowsTestAclError.fromProcessFailure({ code });
    assert(error instanceof WindowsTestAclError);
    assert.equal(
      error.message,
      `${prefix}reason=process_exit; phase=startup; errno=none; exit=${code}; detail=none`
    );
  }
});

test('Windows TEST ACL diagnostics keep nonfinite, fractional and out-of-range codes refused', () => {
  for (const code of [
    NaN,
    Infinity,
    -Infinity,
    0.5,
    -2147483649,
    4294967296,
    '3221225477',
    null,
    undefined,
    {},
  ]) {
    const error = WindowsTestAclError.fromProcessFailure({ code });
    assert(error instanceof WindowsTestAclError);
    assert.equal(
      error.message,
      `${prefix}reason=process_failure; phase=startup; errno=none; exit=none; detail=none`
    );
  }
});

test('Windows TEST ACL diagnostics keep errno strings separate from numeric exit status', () => {
  for (const [code, reason] of [
    ['ENOENT', 'spawn_failure'],
    ['ERR_CHILD_PROCESS_STDIO_MAXBUFFER', 'output_limit'],
  ]) {
    assert.equal(
      WindowsTestAclError.fromProcessFailure({ code }).message,
      `${prefix}reason=${reason}; phase=startup; errno=${code}; exit=none; detail=none`
    );
  }
});

test('Windows TEST ACL diagnostics preserve the exact negative-control category without raw output', () => {
  const error = WindowsTestAclError.fromProcessFailure({
    code: 1,
    stdout: 'phase:owner\nphase:verify_acl\ndetail:leaf-dacl\nTEST-private-output\n',
    stderr: 'TEST-private-stderr',
    message: 'TEST-private-error',
    cmd: 'TEST-private-command',
  });
  assert.equal(
    error.message,
    `${prefix}reason=process_exit; phase=verify_acl; errno=none; exit=1; detail=leaf-dacl`
  );
});

test('Windows TEST ACL diagnostics retain the existing killed-process timeout category', () => {
  const error = WindowsTestAclError.fromProcessFailure({
    code: null,
    killed: true,
    signal: 'SIGTERM',
  });
  assert(error instanceof WindowsTestAclError);
  assert.equal(
    error.message,
    `${prefix}reason=timeout; phase=startup; errno=none; exit=none; detail=none`
  );
});
