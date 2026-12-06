import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { invoke, nativeSnapshot, poll, type DesktopFixture } from './support.mts';
import { isCanonicalOpenCodeV1Version } from '@agent-teams/legacy-agent-host/runtime-compatibility';

import type { ElectronAPI } from '../../../src/shared/types/api.ts';
import type { MemberLogSummary, SendMessageResult } from '../../../src/shared/types/team.ts';
import type { MockUpstreamCall } from '../gateway-provider/mockUpstream.ts';

export const nativeMaximumOutputTokens = 32_000;
export const nativeMaximumInputBytes = 65_536;

export function assertQualifiedRequests(
  calls: readonly MockUpstreamCall[],
  expected: { outputTokens?: number; outputControl?: 'max_completion_tokens' } = {}
): void {
  assert(calls.length > 0, 'The actual runtime must reach the synthetic upstream');
  for (const call of calls) {
    assert.equal(call.path, '/v1/chat/completions');
    assert(
      call.requestedMaxOutputTokens !== null &&
        Number.isSafeInteger(call.requestedMaxOutputTokens) &&
        call.requestedMaxOutputTokens > 0 &&
        call.requestedMaxOutputTokens <= nativeMaximumOutputTokens,
      'Every actual inference request must remain within purchased output bounds'
    );
    if (expected.outputTokens !== undefined)
      assert.equal(
        call.requestedMaxOutputTokens,
        expected.outputTokens,
        'The owning runtime request limit must match the purchased profile without clamping'
      );
    if (expected.outputControl)
      assert.deepEqual(
        call.outputTokenControls,
        [expected.outputControl],
        'Native inference must retain one total-completion limit on the final upstream request'
      );
    assert(
      call.requestBytes <= nativeMaximumInputBytes,
      'Actual runtime input exceeds the purchased request profile'
    );
  }
}

export async function installActualOpenCode(desktop: DesktopFixture): Promise<string> {
  const status = await desktop.page.evaluate(async () => {
    const runtime = (window as unknown as { electronAPI: ElectronAPI }).electronAPI.openCodeRuntime;
    const installed = await runtime.getStatus();
    return installed.installed ? installed : runtime.install();
  });
  assert(
    status.installed && status.binaryPath,
    'Actual isolated OpenCode installation is required'
  );
  assert(
    status.version && isCanonicalOpenCodeV1Version(status.version),
    'The joined profile requires an actual supported stable OpenCode V1 version'
  );
  const measuredVersion = execFileSync(status.binaryPath, ['--version'], {
    cwd: desktop.dirs.sandbox,
    env: desktop.env,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 4096,
  }).trim();
  assert.equal(
    measuredVersion,
    status.version,
    'Installer status must identify the actual native binary'
  );
  await desktop.evidence('opencode-runtime.json', {
    ...status,
    measuredVersion,
    binarySha256: createHash('sha256')
      .update(await readFile(status.binaryPath))
      .digest('hex'),
  });
  return status.version!;
}

export async function sendTurn(
  desktop: DesktopFixture,
  team: string,
  member: string,
  text: string,
  messageId = randomUUID()
): Promise<SendMessageResult> {
  const result = await invoke<SendMessageResult>(desktop.page, 'teams', 'sendMessage', team, {
    member,
    text,
    messageId,
  });
  assert(
    result.deliveredToInbox || result.deliveredViaStdin || result.runtimeDelivery?.accepted,
    `Actual runtime did not accept ${member}'s message`
  );
  assert.equal(result.messageId, messageId, 'Host delivery retains its original message intent');
  return result;
}

export async function expectOutput(
  desktop: DesktopFixture,
  team: string,
  member: string,
  token: string
): Promise<void> {
  await poll(`actual ${member} response fidelity`, async () => {
    const logs = await invoke<MemberLogSummary[]>(
      desktop.page,
      'teams',
      'getMemberLogs',
      team,
      member
    );
    return logs.some(
      (log) =>
        log.lastOutputPreview?.trim() === token ||
        log.recentPreviews?.some(
          (preview) => preview.kind === 'output' && preview.text.trim() === token
        )
    );
  });
  await desktop.evidence(`runtime-response-${member}-${token}.json`, {
    team,
    member,
    token,
    observed: true,
  });
}

export interface ConnectionIdentity {
  installationId: string;
  currentGrantId: string;
}

/** Read only persisted non-secret identity; auth and key plaintext never enters this harness. */
export async function assertSecureCustody(desktop: DesktopFixture): Promise<ConnectionIdentity> {
  const directory = path.join(desktop.dirs['user-data'], 'data', 'gateway-provider');
  const state = JSON.parse(
    await readFile(path.join(directory, 'connection.json'), 'utf8')
  ) as ConnectionIdentity;
  const identity = { installationId: state.installationId, currentGrantId: state.currentGrantId };
  assert(identity.installationId && identity.currentGrantId, 'Connected identity must be durable');
  const vaultFile = path.join(directory, 'gettok-secrets', 'api-keys.json');
  const vault = JSON.parse(await readFile(vaultFile, 'utf8')) as {
    id: string;
    envVarName: string;
    encryptionMethod: string;
    encryptedValue: string;
  }[];
  assert(
    vault.some((item) => item.envVarName.startsWith('GETTOK_AUTH_')),
    'Auth custody must be separate'
  );
  assert(
    vault.some((item) => item.envVarName.startsWith('GATEWAY_KEY_')),
    'Recipient custody must be real'
  );
  assert(
    vault.every(
      (item) => item.encryptionMethod === 'safeStorage' && item.encryptedValue.length > 0
    ),
    'Every native secret must use the actual OS-backed encryption method'
  );
  if (process.platform !== 'win32') assert.equal((await stat(vaultFile)).mode & 0o077, 0);
  const publicKeys = await invoke<{ id: string; envVarName: string }[]>(
    desktop.page,
    'apiKeys',
    'list'
  );
  assert(
    !publicKeys.some((item) => vault.some((secret) => secret.id === item.id)),
    'The generic renderer key editor must never expose managed vault records'
  );
  assertNoSecretFields(await nativeSnapshot(desktop.page));
  await desktop.evidence('native-secure-custody.json', {
    identity,
    encryptedRecordCount: vault.length,
    method: 'safeStorage',
    genericEditorIsolation: true,
  });
  return identity;
}

export function assertNoSecretFields(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  for (const [name, child] of Object.entries(value)) {
    assert(
      !/^(accessToken|refreshToken|credential|codeVerifier|apiKey)$/i.test(name),
      `Secret field crossed a public boundary: ${name}`
    );
    assertNoSecretFields(child);
  }
}
