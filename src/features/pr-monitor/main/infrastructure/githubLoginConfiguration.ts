import type { GitHubLoginConfiguration } from '../../core/application/deviceAuthorization';

const REVIEW_ROUTER_GITHUB_CLIENT_ID = 'Iv23li8WtgsgxmTgepcR';

/** Owner-approved public registration metadata only; never a client secret. */
export function githubLoginConfiguration(): GitHubLoginConfiguration | null {
  const clientIdOverride = process.env.AGENT_TEAMS_GITHUB_CLIENT_ID;
  const kindOverride = process.env.AGENT_TEAMS_GITHUB_APP_KIND;
  const hasOverride = clientIdOverride !== undefined || kindOverride !== undefined;
  const clientId = (hasOverride ? clientIdOverride : REVIEW_ROUTER_GITHUB_CLIENT_ID)?.trim();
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
          ? 'GitHub will show the app permissions you authorize. Pull Requests uses only read requests.'
          : 'Uses the existing Review Router App. It also has write permissions; Pull Requests only reads data. Review repository access on GitHub, then sign in here.',
        ...(!hasOverride && {
          installationUrl: 'https://github.com/apps/review-router-ai/installations/new',
        }),
      }
    : {
        clientId,
        scope: 'repo',
        permissionNotice:
          'For private repositories, GitHub OAuth requires the repo scope, which also permits writes. Pull Requests uses only read requests. Review this access on GitHub before approving.',
      };
}
