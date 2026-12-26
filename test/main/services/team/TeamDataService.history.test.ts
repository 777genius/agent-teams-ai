import { TeamDataService } from '@main/services/team/TeamDataService';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false } }));

describe('workspace history projection', () => {
  it('keeps older project tasks through the same lightweight projection without uncapping dashboard reads', async () => {
    const rawTasks = Array.from({ length: 502 }, (_, index) => ({
      id: `task-${index}`,
      teamName: index === 0 ? 'older-project-team' : 'newer-project-team',
      subject: `Task ${index}`,
      status: 'pending' as const,
      owner: 'lead',
      updatedAt: new Date(index * 1000).toISOString(),
      comments: [
        {
          id: `comment-${index}`,
          author: 'lead',
          text: 'Saved comment',
          createdAt: new Date(index * 1000).toISOString(),
          type: 'comment' as const,
        },
      ],
    }));
    const getAllTasksProjectionSnapshot = vi.fn().mockResolvedValue(rawTasks);
    const service = new TeamDataService(
      {
        listTeams: vi.fn().mockResolvedValue([
          { teamName: 'older-project-team', displayName: 'Older team', projectPath: '/TEST/a' },
          { teamName: 'newer-project-team', displayName: 'Newer team', projectPath: '/TEST/b' },
        ]),
      } as never,
      { getAllTasksProjectionSnapshot } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        getState: vi.fn(async (teamName: string) => ({ teamName, reviewers: [], tasks: {} })),
      } as never
    );
    const dashboard = await service.getAllTasks();
    expect(dashboard).toHaveLength(500);
    expect(dashboard.some((row) => row.id === 'task-0')).toBe(false);
    const history = await service.getAllTasks({ includeHistory: true });
    expect(history).toHaveLength(502);
    expect(history.find((row) => row.id === 'task-0')).toMatchObject({
      teamName: 'older-project-team',
      projectPath: '/TEST/a',
      subject: 'Task 0',
      comments: [expect.objectContaining({ id: 'comment-0', text: 'Saved comment' })],
    });
    expect(await service.getAllTasks()).toHaveLength(500);
    expect(getAllTasksProjectionSnapshot).toHaveBeenCalledTimes(3);
  });
});
