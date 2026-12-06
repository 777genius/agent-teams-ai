import type { AppStartupMemorySnapshot, AppStartupStatus, AppStartupStep } from '@shared/types';

export type MemoryUsageReader = () => NodeJS.MemoryUsage;

export function captureStartupMemorySnapshot(
  readMemoryUsage: MemoryUsageReader = () => process.memoryUsage()
): AppStartupMemorySnapshot {
  const memory = readMemoryUsage();
  return {
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    heapTotalBytes: memory.heapTotal,
    externalBytes: memory.external,
    arrayBuffersBytes: memory.arrayBuffers ?? 0,
  };
}

export function formatStartupMemorySnapshot(memory: AppStartupMemorySnapshot): string {
  return `rss=${formatMiB(memory.rssBytes)} heap=${formatMiB(memory.heapUsedBytes)}/${formatMiB(
    memory.heapTotalBytes
  )} external=${formatMiB(memory.externalBytes)}`;
}

export function formatProcessMemorySnapshot(
  memory: AppStartupMemorySnapshot,
  pid: number = process.pid
): string {
  return `pid=${pid} ${formatStartupMemorySnapshot(memory)} arrayBuffers=${formatMiB(
    memory.arrayBuffersBytes ?? 0
  )}`;
}

export function formatCurrentProcessMemorySnapshot(
  readMemoryUsage: MemoryUsageReader = () => process.memoryUsage(),
  pid: number = process.pid
): string {
  return formatProcessMemorySnapshot(captureStartupMemorySnapshot(readMemoryUsage), pid);
}

function formatMiB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MiB`;
}

export function updateStartupTimeline(
  steps: AppStartupStep[],
  status: Pick<AppStartupStatus, 'phase' | 'message'>,
  update: Partial<AppStartupStatus>,
  now: number,
  memory: AppStartupMemorySnapshot
): AppStartupStep[] {
  if (!update.phase && !update.message) {
    return steps;
  }

  const phase = update.phase ?? status.phase;
  const message = update.message ?? status.message;
  const current = steps[steps.length - 1];

  if (current?.phase !== phase) {
    if (current && !current.finishedAt) {
      current.finishedAt = now;
      current.durationMs = now - current.startedAt;
      current.updatedAt = now;
      current.memoryAtEnd = memory;
    }
    steps.push({
      phase,
      message,
      startedAt: now,
      updatedAt: now,
      memoryAtStart: memory,
    });
    if (steps.length > 32) {
      steps = steps.slice(-32);
    }
  } else {
    current.message = message;
    current.updatedAt = now;
  }
  return steps;
}

export function finishCurrentStartupStep(
  steps: AppStartupStep[],
  now: number,
  memory: AppStartupMemorySnapshot
): void {
  const current = steps[steps.length - 1];
  if (!current || current.finishedAt) {
    return;
  }
  current.finishedAt = now;
  current.durationMs = now - current.startedAt;
  current.updatedAt = now;
  current.memoryAtEnd = memory;
}
