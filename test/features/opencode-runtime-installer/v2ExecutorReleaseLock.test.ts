import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { readOpenCodeV2ExecutorDelivery } from '../../../src/features/opencode-runtime-installer/core/domain/v2ExecutorDelivery';

describe('released OpenCode executor lock', () => {
  it.each([
    ['linux-x64', '1.4.2'],
    ['darwin-arm64', '1.4.4'],
    ['darwin-x64', '1.4.4'],
    ['win32-arm64', '1.4.3'],
    ['win32-x64', '1.4.3'],
  ])('accepts the %s release descriptor', (platform, version) => {
    const lock = JSON.parse(readFileSync('opencode-v2.lock.json', 'utf8'));
    expect(readOpenCodeV2ExecutorDelivery(lock, platform).version).toBe(version);
  });
});
