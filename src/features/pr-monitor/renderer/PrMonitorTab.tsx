import { api, isElectronMode } from '@renderer/api';
import { useStore } from '@renderer/store';

import { useGitHubLogin } from './hooks/useGitHubLogin';
import { useProjectPullRequests } from './hooks/useProjectPullRequests';
import { useSessionNavigation } from './hooks/useSessionNavigation';
import { PullRequestsPage } from './ui/PullRequestsPage';

export function PrMonitorTab({
  projectId,
  contextId,
  isActive,
}: Readonly<{
  projectId: string;
  contextId?: string;
  isActive: boolean;
}>): React.JSX.Element {
  const activeContextId = useStore((state) => state.activeContextId);
  const scopedContextId = contextId ?? activeContextId;
  const state = useProjectPullRequests(projectId, isActive, scopedContextId);
  const login = useGitHubLogin(projectId, isActive, state.connectionChanged, scopedContextId);
  const sessions = useSessionNavigation(
    state.board,
    scopedContextId,
    projectId,
    isActive && state.repository?.connected === true && state.includeLocalSessions
  );
  const open = (value: string): void => {
    try {
      const url = new URL(value);
      if (
        url.protocol !== 'https:' ||
        url.hostname !== 'github.com' ||
        url.username ||
        url.password ||
        url.port
      )
        return;
      if (isElectronMode()) void api.openExternal(url.href);
      else window.open(url.href, '_blank', 'noopener,noreferrer');
    } catch {
      /* Ignore invalid provider links. */
    }
  };
  return (
    <PullRequestsPage
      {...state}
      contextId={scopedContextId}
      projectId={projectId}
      isActive={isActive}
      login={login.login}
      loginError={login.error}
      loginBusy={login.busy}
      onSignIn={() => {
        void login.begin();
      }}
      onSignOut={() => {
        void login.signOut();
      }}
      onCancelLogin={login.cancel}
      hasMore={state.nextPage !== null}
      native={isElectronMode()}
      onSelect={(item) => {
        void state.select(item);
      }}
      onConnect={() => {
        void state.connect();
      }}
      onDisconnect={() => {
        void state.disconnect();
      }}
      onIncludeDeploymentsChange={state.setIncludeDeployments}
      onIncludeLocalSessionsChange={state.setIncludeLocalSessions}
      onConfigureProduction={state.configureProduction}
      onProjectionDisplayed={state.observeProjection}
      onRefresh={state.refresh}
      onLoadMore={() => {
        void state.loadMore();
      }}
      onOpenUrl={open}
      sessionActions={sessions.actions}
      sessionNavigationError={sessions.error}
    />
  );
}
