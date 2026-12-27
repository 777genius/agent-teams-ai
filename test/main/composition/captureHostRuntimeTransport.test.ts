// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { runtimeTransportKeys } from '@agent-teams/legacy-agent-host/runtime-sources';

import { captureHostRuntimeTransport } from '../../../src/main/composition/captureHostRuntimeTransport';

const shell = vi.hoisted(() => ({ env: null as NodeJS.ProcessEnv | null }));
vi.mock('@main/utils/shellEnv', async (original) => ({
  ...(await original<typeof import('../../../src/main/utils/shellEnv')>()),
  getCachedShellEnv: () => shell.env,
}));

afterEach(() => {
  vi.unstubAllEnvs();
  shell.env = null;
});

describe('captured Host network environment', () => {
  it('keeps exact shell overrides and stays lost after a network setting changes', () => {
    for (const key of runtimeTransportKeys) vi.stubEnv(key, undefined);
    vi.stubEnv('HTTP_PROXY', 'http://TEST-user:TEST-secret@proxy.test:8080');
    vi.stubEnv('HTTPS_PROXY', 'http://TEST-process.test');
    vi.stubEnv('SSL_CERT_FILE', './TEST-process-ca.pem');
    vi.stubEnv('ANTHROPIC_API_KEY', 'TEST-not-network');
    shell.env = { HTTP_PROXY: '', SSL_CERT_FILE: './TEST-shell-ca.pem' };
    const captured = captureHostRuntimeTransport();
    expect(captured.material.environment).toEqual({
      HTTP_PROXY: '',
      HTTPS_PROXY: 'http://TEST-process.test',
      SSL_CERT_FILE: './TEST-shell-ca.pem',
    });
    expect(Object.isFrozen(captured.material)).toBe(true);
    expect(Object.isFrozen(captured.material.environment)).toBe(true);
    captured.assertCurrent();
    vi.stubEnv('ANTHROPIC_API_KEY', 'TEST-other');
    captured.assertCurrent();
    shell.env = { ...shell.env, SSL_CERT_FILE: './TEST-replaced-ca.pem' };
    expect(() => captured.assertCurrent()).toThrow('Captured runtime transport unavailable');
    shell.env = { HTTP_PROXY: '', SSL_CERT_FILE: './TEST-shell-ca.pem' };
    expect(() => captured.assertCurrent()).toThrow('Captured runtime transport unavailable');
  });
});
