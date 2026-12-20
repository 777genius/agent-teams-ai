import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findOwnedDesktopProcess, hasLiveGroupMembers } from './process-list.mts';

test('only live members of the selected process group count', () => {
  const listing = `
    100 Z
    100 Z+
    101 S
  `;
  assert.equal(hasLiveGroupMembers(listing, 100), false);
  assert.equal(hasLiveGroupMembers(listing, 101), true);
  assert.equal(hasLiveGroupMembers(`${listing}\n100 S+`, 100), true);
});

test('finds the desktop beneath both Linux shell and Node launcher', () => {
  const listing = `
  100  50 100 pnpm dev:mcp:react
  101 100 100 sh -c node ./tools/agent-debug/dev.mts
  102 101 100 node ./tools/agent-debug/dev.mts
  103 102 103 /usr/bin/node /repo/scripts/dev-with-runtime.mjs --remoteDebuggingPort 9222
  104 103 103 pnpm exec electron-vite dev
  201 200 200 node ./tools/agent-debug/dev.mts
  202 201 202 /usr/bin/node /other/scripts/dev-with-runtime.mjs
`;
  assert.deepEqual(findOwnedDesktopProcess(listing, 100), { launcherPid: 102, wrapperPid: 103 });
});

test('finds the desktop when no shell wrapper is present', () => {
  const listing = `
  100  50 100 pnpm dev:mcp:react
  102 100 100 node ./tools/agent-debug/dev.mts
  103 102 103 /opt/homebrew/bin/node /repo/scripts/dev-with-runtime.mjs
`;
  assert.deepEqual(findOwnedDesktopProcess(listing, 100), { launcherPid: 102, wrapperPid: 103 });
});

test('fails closed if the owned process tree is absent or ambiguous', () => {
  const listing = `
  102 100 100 node ./tools/agent-debug/dev.mts
  103 102 103 /usr/bin/node /repo/scripts/dev-with-runtime.mjs
  104 102 104 /usr/bin/node /repo/scripts/dev-with-runtime.mjs
`;
  assert.throws(() => findOwnedDesktopProcess(listing, 100), /uniquely identify/);
  assert.throws(() => findOwnedDesktopProcess(listing, 200), /uniquely identify/);
});
