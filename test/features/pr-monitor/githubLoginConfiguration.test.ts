import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { githubLoginConfiguration } from '../../../src/features/pr-monitor/main/infrastructure/githubLoginConfiguration';

beforeEach(() => {
  vi.stubEnv('AGENT_TEAMS_GITHUB_CLIENT_ID', undefined);
  vi.stubEnv('AGENT_TEAMS_GITHUB_APP_KIND', undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('native GitHub App registration selection', () => {
  it('uses Agent Teams Connect with read-only permissions', () => {
    expect(githubLoginConfiguration()).toMatchObject({
      clientId: 'Iv23liJbw2OUhvsXiYjV',
      scope: '',
      installationUrl: 'https://github.com/apps/agent-teams-connect/installations/new',
      permissionNotice:
        'Agent Teams Connect has read-only Actions, checks, metadata, pull request and commit-status access. Deployment reports and workflow-file details require GitHub CLI sign-in. Choose repository access on GitHub, then sign in here.',
    });
  });

  it('accepts a paired custom GitHub App registration', () => {
    vi.stubEnv('AGENT_TEAMS_GITHUB_CLIENT_ID', ' TEST_OVERRIDE_CLIENT_ID ');
    vi.stubEnv('AGENT_TEAMS_GITHUB_APP_KIND', 'github-app');
    expect(githubLoginConfiguration()).toMatchObject({
      clientId: 'TEST_OVERRIDE_CLIENT_ID',
      scope: '',
      permissionNotice: expect.stringContaining('Deployment reports and workflow-file details require GitHub CLI sign-in'),
    });
    expect(githubLoginConfiguration()).not.toHaveProperty('installationUrl');
  });

  it('requires an explicit OAuth registration and discloses its broader repo scope', () => {
    vi.stubEnv('AGENT_TEAMS_GITHUB_CLIENT_ID', 'TEST_OAUTH_CLIENT_ID');
    vi.stubEnv('AGENT_TEAMS_GITHUB_APP_KIND', 'oauth-app');
    expect(githubLoginConfiguration()).toMatchObject({
      clientId: 'TEST_OAUTH_CLIENT_ID',
      scope: 'repo',
      permissionNotice: expect.stringContaining('also permits writes'),
    });
    expect(githubLoginConfiguration()?.permissionNotice).toContain(
      'Deployment reports and workflow-file details require GitHub CLI sign-in'
    );
    expect(githubLoginConfiguration()).not.toHaveProperty('installationUrl');
    });
    expect(githubLoginConfiguration()).not.toHaveProperty('installationUrl');
  });

  it.each([
    { name: 'client ID without kind', clientId: 'TEST_OVERRIDE_CLIENT_ID', kind: undefined },
    { name: 'OAuth kind without client ID', clientId: undefined, kind: 'oauth-app' },
    { name: 'blank client ID', clientId: ' ', kind: 'github-app' },
    { name: 'blank kind', clientId: 'TEST_OVERRIDE_CLIENT_ID', kind: '' },
    { name: 'invalid client ID', clientId: 'short', kind: 'github-app' },
    { name: 'invalid kind', clientId: 'TEST_OVERRIDE_CLIENT_ID', kind: 'unknown' },
  ])('rejects $name without borrowing the built-in registration', ({ clientId, kind }) => {
    vi.stubEnv('AGENT_TEAMS_GITHUB_CLIENT_ID', clientId);
    vi.stubEnv('AGENT_TEAMS_GITHUB_APP_KIND', kind);
    expect(githubLoginConfiguration()).toBeNull();
  });
});
