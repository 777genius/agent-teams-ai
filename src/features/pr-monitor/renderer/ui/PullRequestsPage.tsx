import '@pr-monitor/react/inflight.css';

import { useId, useMemo } from 'react';

import { projectRepositoryBoardToInflight } from '@pr-monitor/core';
import { PullRequestList, PullRequestTimeline } from '@pr-monitor/react';
import { InflightBoard } from '@pr-monitor/react/inflight';
import { Button } from '@renderer/components/ui/button';
import { Checkbox } from '@renderer/components/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@renderer/components/ui/collapsible';
import { ChevronRight } from 'lucide-react';

import { GitHubLoginPanel } from './GitHubLoginPanel';
import { ProductionTargetSettings } from './ProductionTargetSettings';

import type {
  DeviceLogin,
  MonitorError,
  ObservedBoardSnapshot,
  ProductionTargetConfig,
  RepositoryStatus,
} from '../../contracts';
import type {
  InflightDisplayedProjection,
  InflightRefreshState,
  PullRequestSnapshot,
  PullRequestSummary,
} from '@pr-monitor/core';

interface PullRequestsPageProps {
  contextId: string;
  projectId: string;
  isActive: boolean;
  repository: RepositoryStatus | null;
  items: readonly PullRequestSummary[];
  board?: ObservedBoardSnapshot | null;
  refreshProgress?: InflightRefreshState | null;
  snapshot: PullRequestSnapshot | null;
  selectedNumber?: number;
  error: MonitorError | null;
  loading: boolean;
  loadingDetail: boolean;
  hasMore: boolean;
  native: boolean;
  includeDeployments?: boolean;
  onIncludeDeploymentsChange?(enabled: boolean): void;
  includeLocalSessions?: boolean;
  onIncludeLocalSessionsChange?(enabled: boolean): void;
  onConfigureProduction?(configuration: ProductionTargetConfig | null): Promise<void>;
  login: DeviceLogin | null;
  loginError: MonitorError | null;
  loginBusy: boolean;
  onSignIn(): void;
  onSignOut(): void;
  onCancelLogin(): void;
  onSelect(item: PullRequestSummary): void;
  onConnect(): void;
  onDisconnect(): void;
  onRefresh(): Promise<void>;
  onLoadMore(): void;
  onOpenUrl(url: string): void;
  sessionActions?: { canOpen(sessionId: string): boolean; open(sessionId: string): void };
  sessionNavigationError?: string | null;
  onProjectionDisplayed?(observation: InflightDisplayedProjection): void;
}

export function PullRequestsPage(props: Readonly<PullRequestsPageProps>): React.JSX.Element {
  const deploymentsId = useId();
  const sessionsId = useId();
  const inflightSnapshot = useMemo(() => {
    if (!props.board) return null;
    const snapshot = projectRepositoryBoardToInflight(props.board);
    return props.board.projection
      ? { ...snapshot, accuracy: props.board.projection.accuracy }
      : snapshot;
  }, [props.board]);
  const installationUrl = props.repository?.login?.installationUrl;
  const deploymentsRequireCli = props.repository?.accountKind === 'device';
  return (
    <section
      aria-label="Pull Requests"
      className="flex min-w-0 flex-1 flex-col gap-5 overflow-auto bg-surface p-6 text-text"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Pull Requests</h1>
          <p className="text-sm text-text-secondary">
            {props.repository
              ? `${props.repository.repository.owner}/${props.repository.repository.repo}`
              : 'GitHub activity for this project'}
          </p>
        </div>
        {props.repository?.connected && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => {
                void props.onRefresh();
              }}
              disabled={props.loading}
            >
              Refresh
            </Button>
            {props.native && props.repository.accountKind === 'device' && (
              <Button
                variant="ghost"
                onClick={props.onSignOut}
                disabled={props.loading || props.loginBusy}
              >
                Sign out
              </Button>
            )}
            {props.native && (
              <Button variant="ghost" onClick={props.onDisconnect} disabled={props.loading}>
                Disconnect
              </Button>
            )}
          </div>
        )}
      </header>
      {props.native && props.repository?.connected && props.onIncludeDeploymentsChange && (
        <label
          htmlFor={deploymentsId}
          className="flex items-center gap-2 text-sm text-text-secondary"
        >
          <Checkbox
            id={deploymentsId}
            aria-label={
              deploymentsRequireCli
                ? 'Read GitHub deployment reports for this project (requires GitHub CLI sign-in)'
                : 'Read GitHub deployment reports for this project (this session only)'
            }
            checked={!deploymentsRequireCli && props.includeDeployments === true}
            disabled={deploymentsRequireCli}
            onCheckedChange={(checked) => props.onIncludeDeploymentsChange?.(checked === true)}
          />
          {deploymentsRequireCli
            ? 'Read GitHub deployment reports for this project (requires GitHub CLI sign-in)'
            : 'Read GitHub deployment reports for this project (this session only)'}
        </label>
      )}
      {props.native && props.repository?.connected && props.onIncludeLocalSessionsChange && (
        <label htmlFor={sessionsId} className="flex items-center gap-2 text-sm text-text-secondary">
          <Checkbox
            id={sessionsId}
            aria-label="Show local agent sessions for this project"
            checked={props.includeLocalSessions === true}
            onCheckedChange={(checked) => props.onIncludeLocalSessionsChange?.(checked === true)}
          />
          Show local agent sessions for this project (this session only; redacted previews; OpenCode
          and Conductor where installed)
        </label>
      )}
      {props.sessionNavigationError && (
        <p role="status" className="text-sm text-text-secondary">
          {props.sessionNavigationError}
        </p>
      )}
      {props.native && props.repository?.connected && props.onConfigureProduction && (
        <ProductionTargetSettings
          key={JSON.stringify([
            props.contextId,
            props.projectId,
            props.repository.repository,
            props.repository.productionTarget ?? null,
          ])}
          {...(props.repository.productionTarget
            ? { target: props.repository.productionTarget }
            : {})}
          busy={props.loading}
          onApply={props.onConfigureProduction}
        />
      )}
      {props.includeDeployments &&
        props.board?.issues.some(
          (issue) => issue.section === 'deployments' && issue.code === 'source_permission_missing'
        ) && (
          <p role="status" className="text-sm text-text-secondary">
            Deployment reports require additional GitHub repository permission. PR and CI reads
            remain available.
          </p>
        )}
      {props.error && (
        <p role="alert" className="rounded border border-border p-3 text-sm">
          {props.error.message}
          {props.error.retryAt && (
            <span> Retry after {new Date(props.error.retryAt).toLocaleTimeString()}.</span>
          )}
        </p>
      )}
      <GitHubLoginPanel
        login={props.login}
        error={props.loginError}
        busy={props.loginBusy}
        onCancel={props.onCancelLogin}
        onOpenUrl={props.onOpenUrl}
      />
      {props.repository && !props.repository.connected && (
        <div className="rounded-lg border border-border p-5">
          <h2 className="mb-2 font-medium">Connect GitHub for this repository</h2>
          <p className="mb-4 max-w-2xl text-sm text-text-secondary">
            Read pull requests, checks and reviews for this project. A signed-in GitHub CLI account
            is preferred. This app uses its credential for the requested reads and does not save it.
            Repository access ends when you disconnect or close the app.
          </p>
          {props.native ? (
            <div className="space-y-3">
              <Button
                onClick={props.onConnect}
                disabled={props.loading || props.loginBusy || props.login !== null}
              >
                Connect GitHub
              </Button>
              {props.repository.login?.available && (
                <div>
                  <p className="mb-3 max-w-2xl text-sm text-text-secondary">
                    {props.repository.login.permissionNotice} Sign-in is saved encrypted on this
                    device. Sign out removes the saved connection.
                  </p>
                  {installationUrl && (
                    <Button
                      variant="outline"
                      className="h-auto max-w-full whitespace-normal"
                      onClick={() => props.onOpenUrl(installationUrl)}
                      disabled={props.loading || props.loginBusy || props.login !== null}
                    >
                      Choose repositories on GitHub
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={props.onSignIn}
                    disabled={props.loading || props.loginBusy || props.login !== null}
                  >
                    Sign in to GitHub
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={props.onSignOut}
                    disabled={props.loading || props.loginBusy || props.login !== null}
                  >
                    Forget saved sign-in
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm">Connect your account from the desktop app.</p>
          )}
        </div>
      )}
      {props.repository?.connected && inflightSnapshot && (
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {Object.values(props.board?.coverage ?? {}).some(
            (coverage) => coverage === 'partial'
          ) && (
            <p role="status" className="px-1 text-xs text-text-secondary">
              Some source data is incomplete. The board shows the evidence currently available.
            </p>
          )}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border">
            {/* The board portals overlays into its own root. A borderless positioned
                viewport keeps the outer frame separate from overlay coordinates. */}
            {/* The programmatic shortcut root is not a keyboard control. Keep
                focus indicators on its actual interactive descendants. */}
            <div className="relative min-h-[520px] min-w-0 flex-1 [contain:size_paint] [&>.inflight-board[tabindex='-1']:focus-visible]:outline-none">
              <InflightBoard
                key={JSON.stringify([props.contextId, props.projectId])}
                snapshot={inflightSnapshot}
                refresh={props.refreshProgress ?? null}
                loadError={props.error?.message ?? null}
                onRefresh={props.onRefresh}
                projectKey={JSON.stringify([props.contextId, props.projectId])}
                isActive={props.isActive}
                onOpenUrl={props.onOpenUrl}
                {...(props.sessionActions ? { sessionActions: props.sessionActions } : {})}
                {...(props.board?.projection
                  ? { projectionGeneration: props.board.projection }
                  : {})}
                {...(props.onProjectionDisplayed
                  ? { onProjectionDisplayed: props.onProjectionDisplayed }
                  : {})}
              />
            </div>
          </div>
        </div>
      )}
      {props.repository?.connected && inflightSnapshot && (
        <Collapsible className="bg-surface-elevated rounded-lg border border-border p-3">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              className="group h-auto w-full justify-start gap-1 whitespace-normal p-0 text-left text-sm font-medium"
            >
              <ChevronRight
                className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90"
                aria-hidden="true"
              />
              Detailed PR inspector · checks, attempts and reviews
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-3 grid min-h-0 gap-5 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.6fr)]">
              <div>
                <PullRequestList
                  items={props.items}
                  selectedNumber={props.selectedNumber}
                  onSelect={props.onSelect}
                  loading={props.loading}
                  error={props.error ? { ...props.error, kind: 'unknown' } : null}
                  onLoadMore={props.hasMore ? props.onLoadMore : undefined}
                />
              </div>
              <div className="min-w-0">
                {props.snapshot ? (
                  <PullRequestTimeline
                    snapshot={props.snapshot}
                    now={new Date().toISOString()}
                    refreshing={props.loading || props.loadingDetail}
                    error={props.error ? { ...props.error, kind: 'unknown' } : null}
                    onOpenUrl={props.onOpenUrl}
                  />
                ) : (
                  <p role="status" className="p-5 text-sm text-text-secondary">
                    {props.loadingDetail
                      ? 'Loading pull request…'
                      : 'Select a pull request to inspect its checks, workflow attempts and reviews.'}
                  </p>
                )}
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
      {props.repository?.connected && !inflightSnapshot && (
        <div className="grid min-h-0 gap-5 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.6fr)]">
          <div>
            <PullRequestList
              items={props.items}
              selectedNumber={props.selectedNumber}
              onSelect={props.onSelect}
              loading={props.loading}
              error={props.error ? { ...props.error, kind: 'unknown' } : null}
              onLoadMore={props.hasMore ? props.onLoadMore : undefined}
            />
          </div>
          <div className="min-w-0">
            {props.snapshot ? (
              <PullRequestTimeline
                snapshot={props.snapshot}
                now={new Date().toISOString()}
                refreshing={props.loading || props.loadingDetail}
                error={props.error ? { ...props.error, kind: 'unknown' } : null}
                onOpenUrl={props.onOpenUrl}
              />
            ) : (
              <p role="status" className="p-5 text-sm text-text-secondary">
                {props.loadingDetail
                  ? 'Loading pull request…'
                  : 'Select a pull request to see checks, workflow attempts and reviews.'}
              </p>
            )}
          </div>
        </div>
      )}
      {!props.repository && props.loading && <p role="status">Loading repository…</p>}
    </section>
  );
}
