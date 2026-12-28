import { registerTeamRoutes } from '@main/http/teams';
import { registerGlobalTasksRoute } from '@main/http/teams/globalTasksRoute';
import { parseGlobalTaskQuery } from '@shared/utils/globalTaskQuery';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import type { HttpServices } from '@main/http';

describe('GET /api/tasks/global', () => {
  it('preserves the bounded default and forwards the explicit history opt-in', async () => {
    const getAllTasks = vi.fn().mockResolvedValue([{ id: 'old-project-task' }]);
    const app = Fastify();
    registerGlobalTasksRoute(app, { teamDataApi: { getAllTasks } } as unknown as HttpServices);
    try {
      expect((await app.inject('/api/tasks/global')).statusCode).toBe(200);
      expect(getAllTasks).toHaveBeenLastCalledWith({});
      const history = await app.inject('/api/tasks/global?includeHistory=true');
      expect(history.json()).toEqual([{ id: 'old-project-task' }]);
      expect(getAllTasks).toHaveBeenLastCalledWith({ includeHistory: true });
      for (const query of [
        'includeHistory=1',
        'includeHistory=true&limit=100000',
        'includeHistory=true&includeHistory=false',
      ]) {
        expect((await app.inject(`/api/tasks/global?${query}`)).statusCode).toBe(400);
      }
      expect(getAllTasks).toHaveBeenCalledTimes(2);
      getAllTasks.mockRejectedValueOnce(new Error('private filesystem detail'));
      const failure = await app.inject('/api/tasks/global?includeHistory=true');
      expect(failure.statusCode).toBe(500);
      expect(failure.json()).toEqual({ error: 'Unable to load team tasks' });
    } finally {
      await app.close();
    }
  });

  it('keeps the team named tasks reachable alongside global task history', async () => {
    const team = { teamName: 'tasks', tasks: [{ id: 'team-task' }] };
    const getTeamData = vi.fn().mockResolvedValue(team);
    const getAllTasks = vi.fn().mockResolvedValue([{ id: 'history-task' }]);
    const app = Fastify();
    registerTeamRoutes(app, {
      teamDataApi: { getTeamData, getAllTasks, getSavedRequest: vi.fn().mockResolvedValue(null) },
    } as unknown as HttpServices);
    try {
      const detail = await app.inject('/api/teams/tasks');
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toEqual(team);
      expect(getTeamData).toHaveBeenCalledExactlyOnceWith('tasks');
      expect(getAllTasks).not.toHaveBeenCalled();

      const history = await app.inject('/api/tasks/global?includeHistory=true');
      expect(history.statusCode).toBe(200);
      expect(history.json()).toEqual([{ id: 'history-task' }]);
      expect(getAllTasks).toHaveBeenCalledExactlyOnceWith({ includeHistory: true });
      expect(getTeamData).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('validates IPC-shaped queries without coercion or arbitrary export limits', () => {
    expect(parseGlobalTaskQuery(undefined)).toEqual({});
    expect(parseGlobalTaskQuery({ includeHistory: true })).toEqual({ includeHistory: true });
    for (const invalid of [null, [], true, { includeHistory: 'true' }, { limit: 99999 }]) {
      expect(parseGlobalTaskQuery(invalid)).toBeNull();
    }
  });
});
