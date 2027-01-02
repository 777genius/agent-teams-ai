#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readOpenCodeV2Contract } from '../../src/features/opencode-compatibility/core/domain/openCodeV2Contract.ts';
import { readOpenCodeV2DeliveryMap } from '../../src/features/opencode-runtime-installer/core/domain/v2Delivery.ts';
import { readOpenCodeV2ExecutorDelivery } from '../../src/features/opencode-runtime-installer/core/domain/v2ExecutorDelivery.ts';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..', '..');
const lockPath = path.join(repoRoot, 'opencode-v2.lock.json');
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));

function fail(message) {
  console.error(`[verify-opencode-v2-lock] ${message}`);
  process.exit(1);
}

if (!lock || typeof lock !== 'object' || Array.isArray(lock)) {
  fail('opencode-v2.lock.json must contain an object');
}

const version = typeof lock.version === 'string' ? lock.version.trim() : '';
if (!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(version)) {
  fail(`version must be an exact release, got ${version || '<empty>'}`);
}
if (lock.sourceRepository !== '777genius/agent-teams-ai') {
  fail(
    `sourceRepository must be 777genius/agent-teams-ai, got ${lock.sourceRepository || '<empty>'}`
  );
}
if (lock.releaseRepository !== '777genius/agent-teams-ai') {
  fail(
    `releaseRepository must be 777genius/agent-teams-ai, got ${lock.releaseRepository || '<empty>'}`
  );
}
if (lock.releaseTag !== `opencode-v2-v${version}`) {
  fail(`releaseTag must be opencode-v2-v${version}, got ${lock.releaseTag || '<empty>'}`);
}
const sourceCommit = typeof lock.sourceCommit === 'string' ? lock.sourceCommit.trim() : '';
if (!/^[a-f0-9]{40}$/.test(sourceCommit)) {
  fail(`sourceCommit must be a 40-hex commit, got ${sourceCommit || '<empty>'}`);
}

const contract = readOpenCodeV2Contract(lock.opencodeV2);
if (!contract) {
  fail('opencodeV2 must be the published engine contract ({ range, qualified }).');
}

let deliveries;
try {
  deliveries = readOpenCodeV2DeliveryMap(lock);
} catch (error) {
  fail(error.message);
}
if (!deliveries) fail('opencodeV2Delivery must contain the pinned platform descriptors.');
for (const [platformKey, descriptor] of Object.entries(deliveries)) {
  if (descriptor.runtimeVersion !== version) {
    fail(`${platformKey}: runtimeVersion must equal ${version}`);
  }
  if (descriptor.sourceCommit !== sourceCommit) {
    fail(`${platformKey}: sourceCommit must equal the lock sourceCommit`);
  }
}

const executorKeys = Object.keys(lock.opencodeV2Executors ?? {});
const deliveryKeys = Object.keys(deliveries);
if (JSON.stringify(executorKeys.sort()) !== JSON.stringify(deliveryKeys.sort())) {
  fail('opencodeV2Executors must contain exactly the pinned delivery platforms.');
}
for (const platformKey of deliveryKeys) {
  try {
    const executor = readOpenCodeV2ExecutorDelivery(lock, platformKey);
    if (executor.version !== deliveries[platformKey].requiredBunVersion) {
      fail(`${platformKey}: executor Bun version must equal requiredBunVersion`);
    }
  } catch (error) {
    fail(error.message);
  }
}

console.log('[verify-opencode-v2-lock] OK');
