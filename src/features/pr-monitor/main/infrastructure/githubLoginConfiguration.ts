import type { GitHubLoginConfiguration } from '../../core/application/deviceAuthorization';

const AGENT_TEAMS_CONNECT_GITHUB_CLIENT_ID = 'Iv23liJbw2OUhvsXiYjV';

/** Owner-approved public registration metadata only; never a client secret. */
export function githubLoginConfiguration(): GitHubLoginConfiguration | null {
  const clientIdOverride = process.env.AGENT_TEAMS_GITHUB_CLIENT_ID;
  const kindOverride = process.env.AGENT_TEAMS_GITHUB_APP_KIND;
  const hasOverride = clientIdOverride !== undefined || kindOverride !== undefined;
  const clientId = (hasOverride ? clientIdOverride : AGENT_TEAMS_CONNECT_GITHUB_CLIENT_ID)?.trim();
  const kind = hasOverride ? kindOverride : 'github-app';
  if (
    !clientId ||
    !/^[a-z\d_.-]{10,100}$/i.test(clientId) ||
    (kind !== 'github-app' && kind !== 'oauth-app')
  )
    return null;
  return kind === 'github-app'
    ? {
        clientId,
        scope: '',
        permissionNotice: hasOverride
          ? 'GitHub will show the app permissions you authorize. Pull Requests uses only read requests. Deployment reports and workflow-file details require GitHub CLI sign-in.'
          : 'Agent Teams Connect has read-only Actions, checks, metadata, pull request and commit-status access. Deployment reports and workflow-file details require GitHub CLI sign-in. Choose repository access on GitHub, then sign in here.',
        ...(!hasOverride && {
          installationUrl: 'https://github.com/apps/agent-teams-connect/installations/new',
        }),
      }
    : {
        clientId,
        scope: 'repo',
        permissionNotice:
          'For private repositories, GitHub OAuth requires the repo scope, which also permits writes. Pull Requests uses only read requests. Deployment reports and workflow-file details require GitHub CLI sign-in. Review this access on GitHub before approving.',
      };
}
