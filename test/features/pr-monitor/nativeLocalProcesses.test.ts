// @vitest-environment node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { nativeLocalProcesses } from '../../../src/features/pr-monitor/main/infrastructure/nativeLocalProcesses';
import {
  parseMacProcessIdentities,
  readMacLocalProcesses,
} from '../../../src/features/pr-monitor/main/infrastructure/unixLocalProcesses';
import {
  parseWindowsLocalProcesses,
  readWindowsLocalProcesses,
  windowsLocalProcessScript,
} from '../../../src/features/pr-monitor/main/infrastructure/windowsLocalProcesses';

const probe = vi.hoisted(() => vi.fn());
vi.mock(
  '../../../src/features/pr-monitor/main/infrastructure/localProcessProbe',
  async (original) => ({
    ...(await original<
      typeof import('../../../src/features/pr-monitor/main/infrastructure/localProcessProbe')
    >()),
    localProcessProbe: probe,
  })
);

describe('native current-user process sources', () => {
  it('filters macOS foreign owners, zombies and malformed birth identities', () => {
    expect(
      parseMacProcessIdentities(
        [
          '501 42 1 S Tue Dec 1 19:59:00 2026',
          '502 43 1 S Tue Dec 1 19:59:00 2026',
          '501 44 1 Z Tue Dec 1 19:59:00 2026',
          '501 45 1 S unknown',
        ].join('\n'),
        501
      ).map((row) => row.pid)
    ).toEqual([42]);
  });

  it('reads macOS command only after current-user cwd admission and rejects a reused PID', async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'TEST-pr-monitor-macos-')));
    try {
      const uid = process.getuid?.() ?? 0;
      probe.mockReset();
      probe
        .mockResolvedValueOnce(
          `${uid} 123 1 S Tue Dec 1 19:59:00 2026\n${uid + 1} 124 1 S Tue Dec 1 19:59:00 2026`
        )
        .mockResolvedValueOnce(`p123\nn${root}\np124\nn${root}\n`)
        .mockResolvedValueOnce('claude TEST')
        .mockResolvedValueOnce(`${uid} 123 1 S Tue Dec 1 19:59:00 2026`)
        .mockResolvedValueOnce(`p123\nn${root}\n`);
      const result = await readMacLocalProcesses([root], new AbortController().signal, uid);
      expect(result).toMatchObject({
        coverage: 'complete',
        processes: [{ pid: 123, command: 'claude TEST', cwd: root }],
      });
      expect(probe.mock.calls.some(([, args]) => args.includes('124'))).toBe(false);
      probe.mockReset();
      probe
        .mockResolvedValueOnce(`${uid} 123 1 S Tue Dec 1 19:59:00 2026`)
        .mockResolvedValueOnce(`p123\nn${root}\n`)
        .mockResolvedValueOnce('claude TEST')
        .mockResolvedValueOnce(`${uid} 123 1 S Tue Dec 1 20:00:00 2026`)
        .mockResolvedValueOnce(`p123\nn${root}\n`);
      expect(await readMacLocalProcesses([root], new AbortController().signal, uid)).toEqual({
        processes: [],
        coverage: 'partial',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps Windows positive scoped rows and reports denied/incomplete reads explicitly', async () => {
    const root = 'C:\\TEST\\registered';
    const json = JSON.stringify({
      partial: false,
      processes: [
        {
          pid: 123,
          parentPid: 1,
          cwd: root,
          command: 'node C:\\TEST\\claude.js',
          startedAt: '2026-12-01T19:59:00Z',
        },
      ],
    });
    expect(parseWindowsLocalProcesses(json, [root])).toMatchObject({
      coverage: 'complete',
      processes: [{ pid: 123, startIdentity: `windows:${Date.parse('2026-12-01T19:59:00Z')}` }],
    });
    expect(parseWindowsLocalProcesses(json, ['C:\\OTHER'])).toEqual({
      processes: [],
      coverage: 'partial',
    });
    expect(parseWindowsLocalProcesses('{"partial":true,"processes":[]}', [root])).toEqual({
      processes: [],
      coverage: 'partial',
    });
    probe.mockReset().mockResolvedValue(json);
    expect(
      (await readWindowsLocalProcesses([root], new AbortController().signal)).processes
    ).toHaveLength(1);
    const args = probe.mock.calls[0]![1] as string[];
    expect(args).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand', expect.any(String)]);
    const script = Buffer.from(args[3]!, 'base64').toString('utf16le');
    expect(script).toContain('GetOwnerSid');
    expect(script).not.toContain('SeDebugPrivilege');
    expect(script).not.toContain('WriteProcessMemory');
    const candidateQuery = script.slice(
      script.indexOf('$processes ='),
      script.indexOf('foreach ($candidate')
    );
    expect(candidateQuery).toContain('SessionId = $sessionId');
    expect(candidateQuery).toContain('ProcessId, ParentProcessId, Name');
    expect(candidateQuery).not.toContain('CommandLine');
    expect(candidateQuery).toContain("$seedNames = @('node.exe'");
    expect(candidateQuery).toContain('HashSet[int]');
    expect(candidateQuery).toContain('$depth -lt 16');
    expect(candidateQuery).toContain('$byPid[[int]$cursor.ParentProcessId]');
    expect(candidateQuery).toContain('$childrenByParent[$parentId]');
    expect(candidateQuery).toContain('$expanded.Add($parentId)');
    expect(candidateQuery).toContain('[void]$selected.Add($childId)');
    expect(candidateQuery).toContain('$queue.Enqueue($childId)');
    expect(candidateQuery.indexOf('$queue.Enqueue($childId)')).toBeGreaterThan(
      candidateQuery.indexOf('[void]$selected.Add($childId)')
    );
    expect(candidateQuery).toContain('Queue[int]');
    expect(candidateQuery).toContain('Select-Object -First 128');
    expect(candidateQuery).toContain('Select-Object -First 2048');
    expect(candidateQuery).toContain('$selected.Count -ge 2048 -and !$selected.Contains($childId)');
    expect(candidateQuery).toContain('$queue.Clear()');
    expect(script.indexOf('foreach ($candidate')).toBeLessThan(script.indexOf('GetOwnerSid'));
    expect(script.indexOf('if (!$admitted) { continue }')).toBeLessThan(
      script.indexOf('CreationDate, CommandLine FROM')
    );
    expect(windowsLocalProcessScript(["C:\\TEST\\'; malicious"])).not.toContain("'; malicious");
  });

  it.each(['darwin', 'win32'] as const)(
    'does not report complete absence after %s access denial',
    async (platform) => {
      probe.mockReset().mockRejectedValue(new Error('Access denied'));
      expect(
        await nativeLocalProcesses(platform).read(
          [path.resolve('TEST')],
          new AbortController().signal
        )
      ).toEqual({ processes: [], coverage: 'unavailable' });
    }
  );

  it.runIf(process.platform === 'linux')(
    'observes a real sandbox Node fixture and its actual birth/cwd',
    async () => {
      const root = await realpath(await mkdtemp(path.join(tmpdir(), 'TEST-pr-monitor-linux-')));
      const script = path.join(root, 'claude.js');
      await writeFile(script, "process.stdout.write('ready\\n'); setInterval(() => {}, 1000);\n");
      const child = spawn(process.execPath, [script], {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      try {
        await once(child.stdout!, 'data');
        const result = await nativeLocalProcesses('linux').read(
          [root],
          new AbortController().signal
        );
        const record = result.processes.find((item) => item.pid === child.pid);
        expect(record).toMatchObject({
          cwd: root,
          command: expect.stringContaining('claude.js'),
          startIdentity: expect.stringMatching(/^proc:\d+$/),
        });
        expect(record!.startedAt).toBeLessThanOrEqual(Date.now());
        expect(record!.startedAt).toBeGreaterThan(Date.now() - 60_000);
        expect(result.processes.every((item) => item.cwd === root)).toBe(true);
      } finally {
        child.kill('SIGTERM');
        if (child.exitCode === null) await once(child, 'exit');
        await rm(root, { recursive: true, force: true });
      }
    }
  );
});
