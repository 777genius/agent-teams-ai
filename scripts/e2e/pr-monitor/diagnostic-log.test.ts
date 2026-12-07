import assert from 'node:assert/strict';
import test from 'node:test';

import { applicationFailureDiagnostics, redactDiagnosticLog } from './diagnostic-log.ts';

test('failure diagnostics select the last 60 matching actual LF/CRLF log lines', () => {
  const lines = Array.from({ length: 65 }, (_, i) => `Electron error ${i}: /TEST/root/source.ts`);
  const log = ['ordinary startup', ...lines, 'unrelated final message'].join('\r\n');
  const diagnostic = applicationFailureDiagnostics(log, '/TEST/root');
  assert.equal(diagnostic.length, 60);
  assert.equal(diagnostic[0], 'Electron error 5: <TEST_ROOT>/source.ts');
  assert.equal(diagnostic.at(-1), 'Electron error 64: <TEST_ROOT>/source.ts');
  assert.deepEqual(
    applicationFailureDiagnostics(log.replaceAll('\r\n', '\n'), '/TEST/root'),
    diagnostic
  );
  assert(diagnostic.every((line) => !/[\r\n]/.test(line)));
});

test('receipts and persisted app logs redact GitHub credentials and credential-bearing dumps', () => {
  const secrets = [
    'opaque-bearer-value',
    'opaque-basic-value',
    'header-secret-value',
    'cookie-secret-value',
    'json-refresh-value',
    'json-access-value',
    'json-device-value',
    'env-token-value',
    'query-secret-value',
    'user:password',
    'ghp_' + 'a'.repeat(36),
    'github_pat_' + 'b'.repeat(82),
    'sk-' + 'c'.repeat(24),
    'xoxb-' + 'd'.repeat(24),
    'TEST_PRIVATE_OAUTH_ACCESS',
    'TEST_SECRET_PROVIDER_PAYLOAD',
  ];
  const log = [
    `GitHub failed: bearer ${secrets[0]}`,
    `GitHub failed: Basic ${secrets[1]}`,
    `GitHub Authorization: custom ${secrets[2]}`,
    `GitHub Set-Cookie: session=${secrets[3]}; HttpOnly`,
    `GitHub body {"refresh_token":"${secrets[4]}"}`,
    `GitHub body {"accessToken":"${secrets[5]}"}`,
    `GitHub body {"device_code":"${secrets[6]}"}`,
    `GitHub GITHUB_TOKEN=${secrets[7]}`,
    `fetch https://example.invalid/path?value=${secrets[8]}`,
    `fetch https://${secrets[9]}@example.invalid/path`,
    ...secrets.slice(10).map((secret) => `GitHub error ${secret}`),
    'Electron failed to load fixture; HTTP 503',
  ].join('\n');
  const persistedLog = redactDiagnosticLog(log, '/TEST/root');
  const receiptLines = applicationFailureDiagnostics(log, '/TEST/root');
  for (const secret of secrets) {
    assert(!persistedLog.includes(secret), 'App log retained a credential');
    assert(!receiptLines.some((line) => line.includes(secret)), 'Receipt retained a credential');
  }
  assert(persistedLog.includes('Electron failed to load fixture; HTTP 503'));
  assert(receiptLines.includes('Electron failed to load fixture; HTTP 503'));
});
