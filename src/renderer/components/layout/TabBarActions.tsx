/**
 * TabBarActions - Right-side action buttons for the tab bar row.
 * Extracted from TabBar to render once (not per-pane).
 * Reads focused pane data from root store selectors (auto-synced via syncRootState).
 */

import { useEffect, useId, useMemo, useState } from 'react';

import { GetTokSubscriptionIndicator } from '@features/gateway-provider/renderer';
import { useAppTranslation } from '@features/localization/renderer';
import {
  countOpenQuestions,
  requestQuestionsView,
  useAttentionInbox,
} from '@features/user-attention/renderer';
import { api, isElectronMode } from '@renderer/api';
import { Badge } from '@renderer/components/ui/badge';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { useStore } from '@renderer/store';
import { getPrereleaseLabel } from '@shared/utils/appVersion';
import {
  AlertCircle,
  Bell,
  HelpCircle,
  Inbox,
  Loader2,
  MessageCircle,
  PanelRight,
  RotateCcw,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { MoreMenu } from './MoreMenu';

function formatDiscordMemberCount(count: number): string {
  if (count >= 10_000) return `${Math.floor(count / 1000)}k`;
  if (count >= 1000) return `${Math.floor(count / 100) / 10}k`;
  return String(count);
}

export const TabBarActions = (): React.JSX.Element => {
  const { t } = useAppTranslation('common');
  const { model: attentionModel, supported: attentionSupported } = useAttentionInbox();
  const attentionCountDescriptionId = useId();
  const questionCount = countOpenQuestions(attentionModel);
  const showQuestionBadge =
    attentionSupported &&
    isElectronMode() &&
    typeof api.saveClarificationAnswers === 'function' &&
    questionCount > 0;
  const {
    unreadCount,
    openNotificationsTab,
    activeTabId,
    openTabs,
    tabSessionData,
    sidebarCollapsed,
    toggleSidebar,
    updateStatus,
    availableVersion,
    downloadProgress,
    rollbackInProgress,
    isPrereleaseInstall,
    openUpdateDialog,
    rollbackUpdate,
    openSettingsTab,
  } = useStore(
    useShallow((s) => ({
      unreadCount: s.unreadCount,
      openNotificationsTab: s.openNotificationsTab,
      activeTabId: s.activeTabId,
      openTabs: s.openTabs,
      tabSessionData: s.tabSessionData,
      sidebarCollapsed: s.sidebarCollapsed,
      toggleSidebar: s.toggleSidebar,
      updateStatus: s.updateStatus,
      availableVersion: s.availableVersion,
      downloadProgress: s.downloadProgress,
      rollbackInProgress: s.rollbackInProgress,
      isPrereleaseInstall: s.isPrereleaseInstall,
      openUpdateDialog: s.openUpdateDialog,
      rollbackUpdate: s.rollbackUpdate,
      openSettingsTab: s.openSettingsTab,
    }))
  );
  const prereleaseLabel = availableVersion ? getPrereleaseLabel(availableVersion) : null;
  const prereleaseBadge = prereleaseLabel ? (
    <span
      data-testid="update-header-prerelease-badge"
      className="rounded px-1 py-0.5 text-[9px] font-semibold uppercase"
      style={{ backgroundColor: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24' }}
    >
      {prereleaseLabel}
    </span>
  ) : null;

  // Hover states for buttons
  const [githubHover, setGithubHover] = useState(false);
  const [discordHover, setDiscordHover] = useState(false);
  const [expandHover, setExpandHover] = useState(false);
  const [updateHover, setUpdateHover] = useState(false);
  const [discordMemberCount, setDiscordMemberCount] = useState<number | null>(null);

  // Derive active tab and session detail for MoreMenu
  const activeTab = useMemo(
    () => openTabs.find((t) => t.id === activeTabId),
    [openTabs, activeTabId]
  );
  const activeTabSessionDetail = activeTabId
    ? (tabSessionData[activeTabId]?.sessionDetail ?? null)
    : null;
  const discordTooltip =
    discordMemberCount !== null
      ? `${t('layout.discord')} - ${discordMemberCount} members`
      : t('layout.discord');

  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.getDiscordMemberCount) return;

    let cancelled = false;
    void api
      .getDiscordMemberCount()
      .then(({ count }) => {
        if (!cancelled && typeof count === 'number' && Number.isFinite(count)) {
          setDiscordMemberCount(count);
        }
      })
      .catch(() => {
        // The Discord button stays usable if the public invite count is unavailable.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div
      className="ml-2 flex shrink-0 items-center gap-1"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      {isPrereleaseInstall && !rollbackInProgress && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              data-testid="update-header-rollback"
              onClick={rollbackUpdate}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors hover:bg-white/5"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <RotateCcw className="size-3.5 shrink-0" />
              <span>{t('updates.rollbackToStable')}</span>
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('updates.rollbackTooltip')}</TooltipContent>
        </Tooltip>
      )}
      {/* Update app button — compact header action so tabs stay usable */}
      {(updateStatus === 'error' ||
        updateStatus === 'available' ||
        updateStatus === 'downloading' ||
        updateStatus === 'downloaded') && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={openUpdateDialog}
              onMouseEnter={() => setUpdateHover(true)}
              onMouseLeave={() => setUpdateHover(false)}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors"
              style={{
                color: updateHover
                  ? 'var(--color-positive-text)'
                  : 'var(--color-positive-action-text)',
                backgroundColor: updateHover ? 'rgba(34, 197, 94, 0.1)' : 'transparent',
              }}
            >
              {updateStatus === 'error' ? (
                t('updates.updateFailed')
              ) : updateStatus === 'downloading' ? (
                <>
                  <Loader2 className="size-3.5 shrink-0 animate-spin" />
                  <span className="tabular-nums">{Math.round(downloadProgress)}%</span>
                </>
              ) : updateStatus === 'downloaded' ? (
                <>
                  {rollbackInProgress
                    ? t('updates.restartToRollback')
                    : t('updates.restartToUpdate')}
                  {prereleaseBadge}
                </>
              ) : (
                <>
                  {t('updates.updateApp')}
                  {prereleaseBadge}
                </>
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {updateStatus === 'error'
              ? t('updates.updateFailed')
              : updateStatus === 'downloading'
                ? t('updates.updatingApp')
                : prereleaseLabel
                  ? t('updates.prereleaseAvailable', { label: prereleaseLabel })
                  : updateStatus === 'downloaded'
                    ? t('updates.downloadedRestartTooltip')
                    : t('updates.newVersionAvailable')}
          </TooltipContent>
        </Tooltip>
      )}

      {/* Notifications bell icon */}
      <GetTokSubscriptionIndicator onSettings={() => openSettingsTab('providers')} />
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={openNotificationsTab}
            className="relative rounded-md p-2 text-text-muted transition-colors hover:bg-surface-raised hover:text-text"
            aria-label={t('notifications.title')}
          >
            <Bell className="size-4" />
            {unreadCount > 0 && (
              <Badge className="absolute -right-0.5 -top-0.5 h-4 min-w-4 justify-center rounded-full px-1 py-0 text-[10px] leading-none dark:bg-[var(--color-text-secondary)]">
                {unreadCount > 99 ? '99+' : unreadCount}
              </Badge>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('notifications.title')}</TooltipContent>
      </Tooltip>

      {/* Human attention is distinct from ordinary notification history. */}
      {attentionSupported && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('attention.title')}
              aria-describedby={attentionModel ? attentionCountDescriptionId : undefined}
              className={`relative inline-flex items-center gap-1 rounded-md px-2 py-2 text-text-muted transition-colors hover:bg-surface-raised hover:text-text ${showQuestionBadge ? 'pr-0' : ''}`}
              onClick={() => {
                const state = useStore.getState();
                const focused = state.paneLayout.panes.find(
                  (p) => p.id === state.paneLayout.focusedPaneId
                );
                const existing = focused?.tabs.find((tab) => tab.type === 'attention');
                if (existing) state.setActiveTab(existing.id);
                else state.openTab({ type: 'attention', label: t('attention.tab') });
              }}
            >
              <Inbox className="size-4" aria-hidden="true" />
              {attentionModel && (
                <span id={attentionCountDescriptionId} className="sr-only">
                  {`${t('attention.tasks')}: ${attentionModel.taskCount}; ${t('attention.chats')}: ${attentionModel.chatCount}`}
                </span>
              )}
              {attentionModel && (attentionModel.taskCount > 0 || attentionModel.chatCount > 0) && (
                <span
                  data-testid="attention-toolbar-counts"
                  className="inline-flex items-center gap-1 text-[10px] font-medium tabular-nums"
                  aria-hidden="true"
                >
                  {attentionModel.taskCount > 0 && (
                    <span className="inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-full bg-red-600 px-1.5 text-xs text-white">
                      <AlertCircle size={12} />
                      {attentionModel.taskCount > 99 ? '99+' : attentionModel.taskCount}
                    </span>
                  )}
                  {attentionModel.chatCount > 0 && (
                    <Badge className="h-6 min-w-6 justify-center gap-1 rounded-full px-1.5 text-xs">
                      <MessageCircle size={12} />
                      {attentionModel.chatCount > 99 ? '99+' : attentionModel.chatCount}
                    </Badge>
                  )}
                </span>
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t('attention.title')}
            {attentionModel && (
              <span className="block text-xs">
                {t('attention.tasks')}: {attentionModel.taskCount} · {t('attention.chats')}:{' '}
                {attentionModel.chatCount}
              </span>
            )}
          </TooltipContent>
        </Tooltip>
      )}

      {showQuestionBadge && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="inline-flex rounded-full transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-emphasis"
              aria-label={t('attention.questionSets.openQuestions', { count: questionCount })}
              onClick={() => {
                const state = useStore.getState();
                const focused = state.paneLayout.panes.find(
                  (pane) => pane.id === state.paneLayout.focusedPaneId
                );
                const existing = focused?.tabs.find((tab) => tab.type === 'attention');
                if (existing) state.setActiveTab(existing.id);
                else state.openTab({ type: 'attention', label: t('attention.tab') });
                const target = useStore.getState().getActiveTab();
                if (target?.type === 'attention')
                  requestQuestionsView(state.activeContextId, target.id);
              }}
            >
              <Badge className="h-6 min-w-6 justify-center gap-1 rounded-full px-1.5 text-xs">
                <HelpCircle size={12} aria-hidden="true" />
                {questionCount > 99 ? '99+' : questionCount}
              </Badge>
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {t('attention.questionSets.openQuestions', { count: questionCount })}
          </TooltipContent>
        </Tooltip>
      )}

      {/* GitHub link */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={async () => {
              if (isElectronMode()) {
                await window.electronAPI.openExternal(
                  'https://github.com/777genius/agent-teams-ai'
                );
                return;
              }

              window.open(
                'https://github.com/777genius/agent-teams-ai',
                '_blank',
                'noopener,noreferrer'
              );
            }}
            onMouseEnter={() => setGithubHover(true)}
            onMouseLeave={() => setGithubHover(false)}
            className="rounded-md p-2 transition-colors"
            style={{
              color: githubHover ? 'var(--color-text)' : 'var(--color-text-muted)',
              backgroundColor: githubHover ? 'var(--color-surface-raised)' : 'transparent',
            }}
            aria-label={t('layout.github')}
          >
            <svg className="size-4" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12Z" />
            </svg>
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('layout.github')}</TooltipContent>
      </Tooltip>

      {/* Discord link */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={async () => {
              if (isElectronMode()) {
                await window.electronAPI.openExternal('https://discord.gg/qtqSZSyuEc');
                return;
              }

              window.open('https://discord.gg/qtqSZSyuEc', '_blank', 'noopener,noreferrer');
            }}
            onMouseEnter={() => setDiscordHover(true)}
            onMouseLeave={() => setDiscordHover(false)}
            className="relative rounded-md p-2 transition-colors"
            style={{
              color: discordHover ? 'var(--color-text)' : 'var(--color-text-muted)',
              backgroundColor: discordHover ? 'var(--color-surface-raised)' : 'transparent',
            }}
            aria-label={discordTooltip}
          >
            <svg className="size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M20.317 4.3698A19.791 19.791 0 0 0 15.4319 3.0a13.873 13.873 0 0 0-.6242 1.2757 18.27 18.27 0 0 0-5.6154 0A13.872 13.872 0 0 0 8.5681 3 19.736 19.736 0 0 0 3.683 4.3698C.5334 9.1048-.319 13.7216.099 18.272a19.9 19.9 0 0 0 6.0892 3.1157 14.96 14.96 0 0 0 1.303-2.1356 12.46 12.46 0 0 1-1.9352-.9351c.1624-.1218.3217-.2462.4763-.3736 3.7294 1.7014 7.772 1.7014 11.4572 0 .1546.1274.3139.2518.4763.3736-.6163.3622-1.2638.6754-1.9352.9351.3654.7439.8041 1.4554 1.303 2.1356A19.9 19.9 0 0 0 23.901 18.272c.5003-5.2737-.8381-9.8482-3.584-13.9022ZM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3334.9555-2.4191 2.1569-2.4191 1.2103 0 2.1757 1.0946 2.1568 2.419 0 1.3334-.9465 2.4191-2.1568 2.4191Zm7.96 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3334.9555-2.4191 2.1569-2.4191 1.2103 0 2.1757 1.0946 2.1568 2.419 0 1.3334-.9465 2.4191-2.1568 2.4191Z" />
            </svg>
            {discordMemberCount !== null && (
              <span className="pointer-events-none absolute -right-1.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#5865F2] px-1 text-[10px] font-semibold leading-none text-white shadow-sm ring-1 ring-[var(--color-surface-sidebar)]">
                {formatDiscordMemberCount(discordMemberCount)}
              </span>
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{discordTooltip}</TooltipContent>
      </Tooltip>

      {/* More menu (Teams, Settings, Extensions, Search, Schedules, Usage, Docs, Export, Analyze) */}
      <MoreMenu
        activeTab={activeTab}
        activeTabSessionDetail={activeTabSessionDetail}
        activeTabId={activeTabId}
      />

      {/* Expand sidebar — rightmost, only when collapsed */}
      {sidebarCollapsed && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={toggleSidebar}
              onMouseEnter={() => setExpandHover(true)}
              onMouseLeave={() => setExpandHover(false)}
              className="mr-1 rounded-md p-2 transition-colors"
              style={{
                color: expandHover ? 'var(--color-text)' : 'var(--color-text-muted)',
                backgroundColor: expandHover ? 'var(--color-surface-raised)' : 'transparent',
              }}
              aria-label={t('layout.expandSidebar')}
            >
              <PanelRight className="size-4" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('layout.expandSidebar')}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
};
