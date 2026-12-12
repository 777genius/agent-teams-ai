import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getLatestQualifiedOpenCodeV2Version } from '@features/opencode-compatibility';
import { repairDesktopOpenCodeSupport } from '@main/services/infrastructure/openCodeSupportRepair';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { OpenCodeRuntimeStatus } from '@shared/types';

const qualifiedV2Available = Boolean(getLatestQualifiedOpenCodeV2Version(process.platform, process.arch));
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'TEST-support-repair-'));
  roots.push(root);
  const binaryPath = join(root, 'opencode');
  await writeFile(binaryPath, 'TEST original selected native bytes');
  let status: OpenCodeRuntimeStatus = {
    installed: true,
    version: '2.1.4',
    binaryPath,
    source: 'override',
    state: 'idle',
    v2Support: 'required',
  };
  let configuration = 'original manifest + explicit override';
  const readNative = vi.fn(async () => status);
  const readConfiguration = vi.fn(async () => configuration);
  const install = vi.fn(async () => {
    status = { ...status, state: 'ready', v2Support: 'ready' };
  });
  return {
    binaryPath,
    readNative,
    readConfiguration,
    install,
    setStatus: (patch: Partial<OpenCodeRuntimeStatus>) => {
      status = { ...status, ...patch };
    },
    setConfiguration: (value: string) => {
      configuration = value;
    },
  };
}

describe('repairDesktopOpenCodeSupport', () => {
  it.skipIf(!qualifiedV2Available)('repairs only support for the same verified explicit native selection', async () => {
    const f = await fixture();
    await expect(
      repairDesktopOpenCodeSupport(f.readNative, f.readConfiguration, f.install)
    ).resolves.toMatchObject({ version: '2.1.4', source: 'override', v2Support: 'ready' });
    expect(f.install).toHaveBeenCalledExactlyOnceWith('2.1.4');
    expect(await readFile(f.binaryPath, 'utf8')).toBe('TEST original selected native bytes');
  });
  it.each(['1.19.4', '2.1.4-beta.1', '3.0.0'])(
    'refuses ineligible native %s before support installation',
    async (version) => {
      const f = await fixture();
      f.setStatus({ version });
      await expect(
        repairDesktopOpenCodeSupport(f.readNative, f.readConfiguration, f.install)
      ).rejects.toThrow('qualified V2');
      expect(f.install).not.toHaveBeenCalled();
    }
  );
  it('refuses an unavailable native installation before effect', async () => {
    const f = await fixture();
    f.setStatus({ installed: false });
    await expect(
      repairDesktopOpenCodeSupport(f.readNative, f.readConfiguration, f.install)
    ).rejects.toThrow('qualified V2');
    expect(f.install).not.toHaveBeenCalled();
  });
  it.skipIf(!qualifiedV2Available)('detects changed native bytes even when path and version remain the same', async () => {
    const f = await fixture();
    f.install.mockImplementation(async () => {
      await writeFile(f.binaryPath, 'TEST changed native bytes');
      f.setStatus({ state: 'ready', v2Support: 'ready' });
    });
    await expect(
      repairDesktopOpenCodeSupport(f.readNative, f.readConfiguration, f.install)
    ).rejects.toThrow('changed during support repair');
  });
  it.skipIf(!qualifiedV2Available)('detects a changed explicit override or manifest after support acquisition', async () => {
    const f = await fixture();
    f.install.mockImplementation(async () => {
      f.setConfiguration('changed');
      f.setStatus({ state: 'ready', v2Support: 'ready' });
    });
    await expect(
      repairDesktopOpenCodeSupport(f.readNative, f.readConfiguration, f.install)
    ).rejects.toThrow('changed during support repair');
  });
  it.skipIf(!qualifiedV2Available)('does not report success for missing or corrupt support after acquisition', async () => {
    const f = await fixture();
    f.install.mockImplementation(async () => undefined);
    await expect(
      repairDesktopOpenCodeSupport(f.readNative, f.readConfiguration, f.install)
    ).rejects.toThrow('could not be verified');
  });
});
