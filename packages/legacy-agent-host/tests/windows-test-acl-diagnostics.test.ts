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

test('Windows TEST ACL owner diagnostics distinguish the observing token without printing SIDs', () => {
  for (const ownerKind of ['user', 'system', 'administrators', 'other', 'unknown']) {
    for (const match of ['true', 'false', 'unknown']) {
      const error = WindowsTestAclError.fromProcessFailure({
        code: 1,
        stdout: `phase:verify_acl\ndetail:leaf-owner\nleaf-owner-kind:${ownerKind}\nleaf-observer-token-owner-match:${match}\nS-1-5-21-TEST-private\n`,
        stderr: 'TEST-private-key',
      });
      assert.equal(
        error.message,
        `${prefix}reason=process_exit; phase=verify_acl; errno=none; exit=1; detail=leaf-owner; owner_kind=${ownerKind}; observer_token_owner_match=${match}` +
          '; node_primary_owner_kind=unknown; node_primary_user_match=unknown'
      );
    }
  }
});

test('Windows TEST ACL owner diagnostics keep unobserved and malformed relations unknown', () => {
  for (const stdout of [
    '',
    'leaf-owner-kind:S-1-5-21-TEST-private\nleaf-observer-token-owner-match:TEST-private-key\n',
  ]) {
    const error = WindowsTestAclError.fromProcessFailure({
      code: 1,
      stdout: `phase:verify_acl\ndetail:leaf-owner\n${stdout}`,
    });
    assert.equal(
      error.message,
      `${prefix}reason=process_exit; phase=verify_acl; errno=none; exit=1; detail=leaf-owner; owner_kind=unknown; observer_token_owner_match=unknown` +
        '; node_primary_owner_kind=unknown; node_primary_user_match=unknown'
    );
  }
  const nonOwner = WindowsTestAclError.fromProcessFailure({
    code: 1,
    stdout:
      'detail:leaf-dacl\nleaf-owner-kind:administrators\nleaf-observer-token-owner-match:true\n' +
      'leaf-node-primary-owner-kind:administrators\nleaf-node-primary-user-match:false\n',
  });
  assert.equal(
    nonOwner.message,
    `${prefix}reason=process_exit; phase=startup; errno=none; exit=1; detail=leaf-dacl`
  );
});

test('Windows TEST ACL diagnostics keep the calling Node primary token separate from the observer', () => {
  for (const ownerKind of ['user', 'system', 'administrators', 'other', 'unknown']) {
    for (const match of ['true', 'false', 'unknown']) {
      const error = WindowsTestAclError.fromProcessFailure({
        code: 1,
        stdout: `phase:verify_acl\ndetail:leaf-owner\nleaf-owner-kind:administrators\nleaf-observer-token-owner-match:true\nleaf-node-primary-owner-kind:${ownerKind}\nleaf-node-primary-user-match:${match}\nS-1-5-21-TEST-private\nleaf-node-pid:424242\n`,
        stderr: '/TEST-private-path/TEST-private-credential',
      });
      assert.equal(
        error.message,
        `${prefix}reason=process_exit; phase=verify_acl; errno=none; exit=1; detail=leaf-owner; owner_kind=administrators; observer_token_owner_match=true` +
          `; node_primary_owner_kind=${ownerKind}; node_primary_user_match=${match}`
      );
    }
  }
});

test('Windows TEST ACL calling Node observations retain missing and malformed fields as unknown', () => {
  for (const stdout of [
    '',
    'leaf-node-primary-owner-kind:S-1-5-21-TEST-private\nleaf-node-primary-user-match:TEST-private-key\n',
    'leaf-node-primary-owner-kind:User\nleaf-node-primary-user-match:TRUE\n',
    'leaf-node-primary-owner-kind:administrators/private\nleaf-node-primary-user-match:true/private\n',
  ]) {
    const error = WindowsTestAclError.fromProcessFailure({
      code: 1,
      stdout: `phase:verify_acl\ndetail:leaf-owner\n${stdout}`,
    });
    assert.equal(
      error.message,
      `${prefix}reason=process_exit; phase=verify_acl; errno=none; exit=1; detail=leaf-owner; owner_kind=unknown; observer_token_owner_match=unknown` +
        '; node_primary_owner_kind=unknown; node_primary_user_match=unknown'
    );
  }
});

test('Windows TEST ACL observer timeout preserves the already emitted original owner refusal', () => {
  const error = WindowsTestAclError.fromProcessFailure({
    code: null,
    killed: true,
    signal: 'SIGTERM',
    stdout: 'phase:verify_acl\ndetail:leaf-owner\nleaf-owner-kind:administrators\nleaf-observer-token-owner-match:true\n',
  });
  assert.equal(
    error.message,
    `${prefix}reason=timeout; phase=verify_acl; errno=none; exit=none; detail=leaf-owner; owner_kind=administrators; observer_token_owner_match=true` +
      '; node_primary_owner_kind=unknown; node_primary_user_match=unknown'
  );
});
