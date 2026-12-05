import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const audit = process.env.PR_MONITOR_E2E_RUNTIME_AUDIT;
const version = process.env.PR_MONITOR_E2E_RUNTIME_VERSION;
assert(audit && version, 'Owned runtime fixture configuration is required.');
const args = process.argv.slice(2);

// Windows starts one bounded OpenCode startup-cleanup bridge before the app is
// ready. It is not an agent/runtime launch: the disposable fixture has no hosts,
// so the only truthful answer is "drained". Validate the exact read-only request
// and deny every other bridge command or agent invocation.
if (process.platform === 'win32' && args[0] === 'runtime' && args[1] === 'opencode-command') {
  assert.deepEqual(args.filter((_, index) => index !== 4 && index !== 6), [
    'runtime', 'opencode-command', '--json', '--input', '--output',
  ]);
  const input = args[4];
  const output = args[6];
  assert(typeof input === 'string' && path.isAbsolute(input));
  assert.equal(output, input + '.output.json');
  const root = path.dirname(audit);
  const bridge = path.dirname(input);
  assert(bridge.startsWith(root + path.sep), 'Startup cleanup input escaped disposable test root');
  assert.equal(path.basename(bridge), 'claude-team-opencode-bridge');
  assert.equal(realpathSync(bridge), bridge, 'Startup cleanup bridge directory must not be a symlink');
  assert(statSync(input).isFile());
  const request = JSON.parse(readFileSync(input, 'utf8'));
  assert.equal(request.schemaVersion, 1);
  assert.equal(request.command, 'opencode.cleanupStartupHosts');
  assert.match(request.requestId, /^opencode-startup-cleanup-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
  assert.equal(request.body?.reason, 'startup');
  assert.equal(request.body?.mode, 'stale');
  assert(Number.isSafeInteger(request.timeoutMs) && request.timeoutMs > 0 && request.timeoutMs <= 120_000);
  const response = {
    ok: true,
    schemaVersion: request.schemaVersion,
    requestId: request.requestId,
    command: request.command,
    completedAt: new Date().toISOString(),
    durationMs: 1,
    runtime: {
      providerId: 'opencode',
      binaryPath: null,
      binaryFingerprint: null,
      version: null,
      capabilitySnapshotId: null,
    },
    diagnostics: [],
    data: {
      cleaned: 0,
      remaining: 0,
      hosts: [],
      diagnostics: [],
      startupCleanup: { completion: 'drained', coverage: 'complete', survivingPids: [] },
    },
  };
  writeFileSync(output, JSON.stringify(response), { flag: 'wx' });
  appendFileSync(audit, JSON.stringify(['__fixture_opencode_startup_cleanup_drained__']) + '\\n');
  process.stdout.write(JSON.stringify(response) + '\\n');
} else {
  appendFileSync(audit, JSON.stringify(args) + '\\n');
  if (args.length === 1 && args[0] === '--version') process.stdout.write(version + '\\n');
  else process.exitCode = 77;
}
