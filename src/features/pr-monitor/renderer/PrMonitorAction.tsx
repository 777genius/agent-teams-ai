import { useEffect, useState } from 'react';

import { api } from '@renderer/api';
import { Button } from '@renderer/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { useStore } from '@renderer/store';
import { GitPullRequest } from 'lucide-react';

interface Props {
  projectId: string | null;
}

/** Project-owned entry point: the caller supplies the verified team project, never global selection. */
export function PrMonitorAction({ projectId }: Readonly<Props>): React.JSX.Element | null {
  const contextId = useStore((state) => state.activeContextId);
  const scope = projectId ? `${contextId}\0${projectId}` : null;
  const [eligible, setEligible] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setEligible(null);
    if (projectId && api.prMonitor)
      void api.prMonitor
        .describe({ contextId, projectId })
        .then((result) => {
          if (!cancelled && result.ok) setEligible(scope);
        })
        .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [contextId, projectId, scope]);
  if (!projectId || !scope || eligible !== scope) return null;
  const open = (): void => {
    const store = useStore.getState();
    const existing = store
      .getAllPaneTabs()
      .find(
        (tab) =>
          tab.type === 'pr-monitor' &&
          tab.projectId === projectId &&
          (tab.contextId ?? contextId) === contextId
      );
    if (existing) store.setActiveTab(existing.id);
    else store.openTab({ type: 'pr-monitor', projectId, contextId, label: 'Pull Requests' });
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Open project pull requests" onClick={open}>
          <GitPullRequest className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Pull Requests</TooltipContent>
    </Tooltip>
  );
}
