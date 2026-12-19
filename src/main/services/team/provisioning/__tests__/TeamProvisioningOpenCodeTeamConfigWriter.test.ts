import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { TeamMessageFeedService } from '../../TeamMessageFeedService';
import {
  buildOpenCodeTeamConfig,
  writeOpenCodeTeamConfig,
  type WriteOpenCodeTeamConfigPorts,
} from '../TeamProvisioningOpenCodeTeamConfigWriter';

import type { TeamConfig, TeamCreateRequest } from '@shared/types';

function buildRequest(overrides: Partial<TeamCreateRequest> = {}): TeamCreateRequest {
  return {
    teamName: 'runtime-team',
    displayName: ' Runtime Team ',
    description: 'Build runtime features',
    color: '#336699',
    cwd: '/repo',
    prompt: 'Start work',
    providerId: 'codex',
    model: 'gpt-5.4',
    effort: 'high',
    members: [],
    ...overrides,
  } as TeamCreateRequest;
}

describe('TeamProvisioningOpenCodeTeamConfigWriter', () => {
  it('builds the exact OpenCode team config shape with normalized providers and MCP policy', () => {
    const request = buildRequest({
      providerId: 'not-a-provider' as TeamCreateRequest['providerId'],
    });
    const members: TeamCreateRequest['members'] = [
      {
        name: 'Builder',
        role: 'Implement',
        workflow: 'Build features',
        isolation: 'worktree',
        providerId: 'opencode',
        model: 'opencode/openai/gpt-5.4',
        effort: 'medium',
        mcpPolicy: {
          mode: 'strictAllowlist',
          scopes: { user: false, project: true },
          serverNames: [' github ', 'github', '', 'linear'],
        },
        cwd: ' /repo/builder ',
      },
      {
        name: 'Reviewer',
        role: 'Review',
        workflow: 'Inspect changes',
        isolation: 'none' as unknown as TeamCreateRequest['members'][number]['isolation'],
        providerId: 'bad-provider' as TeamCreateRequest['members'][number]['providerId'],
        model: 'gpt-5.4',
        effort: 'low',
        mcpPolicy: {
          mode: 'inheritLead',
        },
        cwd: '   ',
      },
    ];

    expect(buildOpenCodeTeamConfig(request, members, 123)).toEqual({
      name: 'Runtime Team',
      description: 'Build runtime features',
      color: '#336699',
      projectPath: '/repo',
      createdAt: 123,
      members: [
        {
          name: 'team-lead',
          role: 'Team Lead',
          agentType: 'team-lead',
          providerId: undefined,
          model: 'gpt-5.4',
          effort: 'high',
          cwd: '/repo',
        },
        {
          name: 'Builder',
          role: 'Implement',
          workflow: 'Build features',
          isolation: 'worktree',
          providerId: 'opencode',
          model: 'opencode/openai/gpt-5.4',
          effort: 'medium',
          mcpPolicy: {
            mode: 'strictAllowlist',
            scopes: { user: false, project: true },
            serverNames: ['github', 'linear'],
          },
          cwd: '/repo/builder',
        },
        {
          name: 'Reviewer',
          role: 'Review',
          workflow: 'Inspect changes',
          isolation: undefined,
          providerId: undefined,
          model: 'gpt-5.4',
          effort: 'low',
          mcpPolicy: undefined,
          cwd: undefined,
        },
      ],
    });
  });

  it('writes config.json atomically under the teams base path and invalidates the team cache', async () => {
    const calls: string[] = [];
    const writes: Array<{ filePath: string; contents: string }> = [];
    const ports: WriteOpenCodeTeamConfigPorts = {
      getTeamsBasePath: () => '/teams',
      writeFileAtomic: async (filePath, contents) => {
        calls.push(`write:${filePath}`);
        writes.push({ filePath, contents });
      },
      invalidateTeam: (teamName) => {
        calls.push(`invalidate:${teamName}`);
      },
    };

    await writeOpenCodeTeamConfig(
      buildRequest({
        displayName: '   ',
        members: [{ name: 'Builder', role: 'Implement', providerId: 'codex' }],
      }),
      [{ name: 'Builder', role: 'Implement', providerId: 'codex' }],
      123,
      ports
    );

    expect(writes).toEqual([
      {
        filePath: path.join('/teams', 'runtime-team', 'config.json'),
        contents: `${JSON.stringify(
          {
            name: 'runtime-team',
            description: 'Build runtime features',
            color: '#336699',
            projectPath: '/repo',
            createdAt: 123,
            members: [
              {
                name: 'team-lead',
                role: 'Team Lead',
                agentType: 'team-lead',
                providerId: 'codex',
                model: 'gpt-5.4',
                effort: 'high',
                cwd: '/repo',
              },
              {
                name: 'Builder',
                role: 'Implement',
                providerId: 'codex',
              },
            ],
          },
          null,
          2
        )}\n`,
      },
    ]);
    expect(calls).toEqual([
      `write:${path.join('/teams', 'runtime-team', 'config.json')}`,
      'invalidate:runtime-team',
    ]);

    // A new app process has no in-memory synthetic bootstrap timestamp cache.
    const createFeed = () =>
      new TeamMessageFeedService({
        getConfig: async () => JSON.parse(writes[0]?.contents ?? '{}') as TeamConfig,
        getInboxMessages: async () => [],
        getLeadSessionMessages: async () => [],
        getSentMessages: async () => [],
      });
    const before = await createFeed().getFeed('runtime-team');
    const after = await createFeed().getFeed('runtime-team');
    expect(before.messages).toHaveLength(1);
    expect(before.messages[0]?.timestamp).toBe(new Date(123).toISOString());
    expect(after.messages).toEqual(before.messages);
    expect(after.feedRevision).toBe(before.feedRevision);
  });
});
