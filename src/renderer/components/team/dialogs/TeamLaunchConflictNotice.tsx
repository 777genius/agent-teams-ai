import React from 'react';

import { AlertTriangle, X } from 'lucide-react';

interface TeamLaunchConflictNoticeProps {
  title: string;
  description: string;
  workingDirectoryLabel: string;
  workingDirectory: string;
  onDismiss(): void;
}

export const TeamLaunchConflictNotice = ({
  title,
  description,
  workingDirectoryLabel,
  workingDirectory,
  onDismiss,
}: TeamLaunchConflictNoticeProps): React.JSX.Element => (
  <div
    className="rounded-md border p-3 text-xs"
    style={{
      backgroundColor: 'var(--warning-bg)',
      borderColor: 'var(--warning-border)',
      color: 'var(--warning-text)',
    }}
  >
    <div className="flex items-start gap-2">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{title}</p>
        <p className="opacity-80">{description}</p>
        <p className="text-[11px] opacity-70">
          {workingDirectoryLabel} <span className="font-mono">{workingDirectory}</span>
        </p>
      </div>
      <button
        type="button"
        className="shrink-0 rounded p-0.5 opacity-60 transition-colors hover:opacity-100"
        onClick={onDismiss}
      >
        <X className="size-3.5" />
      </button>
    </div>
  </div>
);
