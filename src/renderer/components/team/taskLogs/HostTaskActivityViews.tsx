import { useCallback, useEffect, useRef, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@renderer/components/ui/collapsible';
import { MessageSquare } from 'lucide-react';

import { WorkflowTimeline } from '../dialogs/StatusHistoryTimeline';
import { PartialHistoryStatus } from '../HostPartialHistoryStatus';
import { HostMemberActivityLog } from '../members/HostMemberActivityLog';

import type {
  HostTaskActivityView,
  HostTaskExactLogs,
  HostTaskLogDetail,
  HostTaskLogStream,
  HostTaskLogSummary,
} from '@shared/types/teamActivity';

/** Original Task tabs consume normalized Host observations directly, without transcript chunks/clocks. */
export const HostTaskActivityIndex = ({
  teamName,
  value,
  mode,
}: {
  teamName: string;
  value: HostTaskActivityView | HostTaskExactLogs;
  mode: 'activity' | 'exact';
}) => {
  const { t } = useAppTranslation('team');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detail, setDetail] = useState<HostTaskLogDetail | null>(null);
  const [status, setStatus] = useState('');
  const serial = useRef(0);
  const revision = value.items.map((item) => item.sourceGeneration).join('|');
  const invalidate = useCallback(() => {
    serial.current++;
  }, []);
  useEffect(() => {
    invalidate();
    setExpanded(null);
    setDetail(null);
    setStatus('');
    return invalidate;
  }, [teamName, value.taskId, revision, invalidate]);
  async function setOpen(item: HostTaskLogSummary, open: boolean) {
    if (!open) {
      if (expanded !== item.id) return;
      serial.current++;
      setExpanded(null);
      setDetail(null);
      return;
    }
    const request = ++serial.current;
    setExpanded(item.id);
    setDetail(null);
    setStatus(t('taskActivity.loadingDetails'));
    try {
      const result =
        mode === 'exact'
          ? await api.teams.getTaskExactLogDetail(
              teamName,
              value.taskId,
              item.id,
              item.sourceGeneration
            )
          : await api.teams.getTaskActivityDetail(teamName, value.taskId, item.id);
      if (serial.current !== request) return;
      if (result.status !== 'ok') {
        setStatus(
          result.status === 'stale' ? t('hostActivity.changed') : t('hostActivity.unavailable')
        );
        return;
      }
      if (
        !('kind' in result.detail) ||
        result.detail.kind !== 'host_task_log_detail' ||
        result.detail.taskId !== value.taskId ||
        result.detail.id !== item.id ||
        result.detail.sourceGeneration !== item.sourceGeneration
      ) {
        setStatus(t('hostActivity.changed'));
        return;
      }
      setDetail(result.detail);
      setStatus('');
    } catch {
      if (serial.current === request) setStatus(t('hostActivity.unavailable'));
    }
  }
  return (
    <div className="space-y-3 text-xs">
      {value.gaps.length > 0 && <PartialHistoryStatus gaps={value.gaps} />}
      {'historyEvents' in value && value.historyEvents && value.historyEvents.length > 0 && (
        <WorkflowTimeline events={value.historyEvents} />
      )}
      {value.items.length === 0 && (
        <p className="text-[var(--color-text-muted)]">{t('claudeLogs.noLogsYet')}</p>
      )}
      {value.items.map((item) => (
        <Collapsible
          key={item.id}
          open={expanded === item.id}
          onOpenChange={(open) => void setOpen(item, open)}
          className="rounded-md border border-[var(--color-border)]"
        >
          <CollapsibleTrigger
            className="flex w-full items-center gap-2 px-3 py-2 text-left"
            data-host-task-member={item.memberName}
            data-host-task-generation={item.generation}
          >
            <span className="truncate">{item.memberName}</span>
            {item.messageCount > 0 && (
              <span className="flex items-center gap-0.5 text-[var(--color-text-muted)]">
                <MessageSquare size={9} />
                {item.messageCount}
              </span>
            )}
          </CollapsibleTrigger>
          <CollapsibleContent className="border-t border-[var(--color-border)] p-3">
            {expanded === item.id && (
              <>
                {status && <p role="status">{status}</p>}
                {detail && (
                  <HostMemberActivityLog
                    log={detail.log}
                    expanded={true}
                    onToggle={() => void setOpen(item, false)}
                  />
                )}
              </>
            )}
          </CollapsibleContent>
        </Collapsible>
      ))}
    </div>
  );
};
export const HostTaskActivityStream = ({ value }: { value: HostTaskLogStream }) => {
  const [expanded, setExpanded] = useState<string | null>(null);
  useEffect(() => setExpanded(null), [value.taskId]);
  return (
    <div className="space-y-3 text-xs">
      {value.gaps.length > 0 && <PartialHistoryStatus gaps={value.gaps} />}
      {value.logs.map((log) => (
        <HostMemberActivityLog
          key={log.sessionId}
          log={log}
          expanded={expanded === log.sessionId}
          onToggle={() => setExpanded(expanded === log.sessionId ? null : log.sessionId)}
        />
      ))}
    </div>
  );
};
