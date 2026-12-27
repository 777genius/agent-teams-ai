import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

const runtime = createRequire(import.meta.url)('../src/internal/runtime.js') as {
  createTeam(
    context: { claudeDir: string; teamName: string },
    flags: Record<string, unknown>
  ): Promise<unknown>;
  launchTeam(
    context: { claudeDir: string; teamName: string },
    flags: Record<string, unknown>
  ): Promise<unknown>;
};
const roots: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(teamName: string) {
  const claudeDir = mkdtempSync(join(tmpdir(), 'TEST-host-http-intent-'));
  roots.push(claudeDir);
  vi.stubEnv('CLAUDE_TEAM_CONTROL_URL', '');
  const fetch = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ runId: 'TEST-run', teamName }), { status: 200 })
  );
  vi.stubGlobal('fetch', fetch);
  return {
    context: { claudeDir, teamName },
    fetch,
    flags: { controlUrl: 'http://127.0.0.1:43123', waitForReady: false },
  };
}

it('preserves the client Create command across explicit retries at the original public route', async () => {
  const f = fixture('test-create');
  const command = { commandId: 'TEST-create', idempotencyKey: 'TEST-create' };
  const input = { ...f.flags, command, projectContextMode: 'shared', members: [] };
  await runtime.createTeam(f.context, input);
  await runtime.createTeam(f.context, input);
  expect(f.fetch.mock.calls.map(([url]) => url)).toEqual(
    Array(2).fill('http://127.0.0.1:43123/api/teams')
  );
  const bodies = f.fetch.mock.calls.map(([, init]) =>
    JSON.parse((init as RequestInit).body as string)
  );
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0]).toMatchObject({ teamName: 'test-create', command });
});

it('forwards original shared and project launch sources without generating or rewriting an intent', async () => {
  const f = fixture('host-team:TEST-owner');
  const command = { commandId: 'TEST-launch', idempotencyKey: 'TEST-launch' };
  const roster = {
    expectedRevision: 'a'.repeat(64),
    members: [{ name: 'alice' }],
    savedSettings: { cwd: '/TEST/project', projectContextMode: 'shared' },
  };
  const original = {
    ...f.flags,
    cwd: '/TEST/project',
    command,
    roster,
    savedSettingsFingerprint: roster.expectedRevision,
    modelPreparation: { preparationId: 'TEST-original', selections: [{ memberId: 'alice' }] },
  };
  await runtime.launchTeam(f.context, original);
  await runtime.launchTeam(f.context, original);
  const bodies = f.fetch.mock.calls.map(([, init]) =>
    JSON.parse((init as RequestInit).body as string)
  );
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0]).toMatchObject({
    command,
    roster,
    savedSettingsFingerprint: roster.expectedRevision,
    modelPreparation: original.modelPreparation,
  });
  expect(f.fetch.mock.calls.map(([url]) => url)).toEqual(
    Array(2).fill('http://127.0.0.1:43123/api/teams/host-team%3ATEST-owner/launch')
  );
});
