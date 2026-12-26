import { HttpAPIClient } from '@renderer/api/httpClient';
import { afterEach, expect, it, vi } from 'vitest';

import type { GlobalTask } from '@shared/types/team';

class MockEventSource {
  addEventListener(): void {}
  close(): void {}
}

afterEach(() => vi.unstubAllGlobals());

it('fetches global tasks outside the team namespace and preserves ISO string DTO fields', async () => {
  vi.stubGlobal('EventSource', MockEventSource);
  const iso = '2026-12-26T12:34:56.000Z';
  const tasks: GlobalTask[] = [
    {
      id: 'task-1',
      subject: iso,
      status: 'completed',
      teamName: 'tasks',
      teamDisplayName: 'Tasks',
      createdAt: iso,
      updatedAt: iso,
      workIntervals: [{ startedAt: iso, completedAt: iso }],
    },
  ];
  const fetch = vi.fn().mockImplementation(async () => new Response(JSON.stringify(tasks)));
  vi.stubGlobal('fetch', fetch);
  const client = new HttpAPIClient('http://localhost:9999');

  for (const [query, suffix] of [
    [undefined, ''],
    [{ includeHistory: false }, ''],
    [{ includeHistory: true }, '?includeHistory=true'],
  ] as const) {
    const result = await client.teams.getAllTasks(query);
    expect(result).toEqual(tasks);
    expect(typeof result[0].createdAt).toBe('string');
    expect(typeof result[0].workIntervals?.[0].completedAt).toBe('string');
    expect(fetch).toHaveBeenLastCalledWith(
      `http://localhost:9999/api/tasks/global${suffix}`,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  }
});
