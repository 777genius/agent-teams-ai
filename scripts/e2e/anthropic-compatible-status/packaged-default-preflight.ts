import type { GatewayRequest } from './default-model-gateway.ts';

export interface PreflightEvent {
  at: string;
  event: string;
  providerId?: string;
  cwd?: string;
  ok?: boolean;
  args?: string[];
  modelIds?: string[];
  blockingMessages?: string[];
}

export type DiagnosticRequirement = 'fresh-diagnostic' | 'quiet-drain';

/** Original SDK requests at the owned loopback boundary; catalog reads cannot prove a model probe. */
export function hostDiagnosticProgress(
  requests: readonly GatewayRequest[],
  priorCount: number,
  requirement: DiagnosticRequirement,
  model: string
) {
  const messages = requests.filter(
    (entry) => entry.method === 'POST' && entry.path === '/v1/messages'
  );
  const selected = messages.filter((entry) => entry.model === model);
  const fresh = requests
    .slice(priorCount)
    .filter(
      (entry) => entry.method === 'POST' && entry.path === '/v1/messages' && entry.model === model
    );
  const allSucceeded = messages.every(
    (entry) => !entry.completed || (entry.authorized && entry.allowed)
  );
  return {
    requestCount: messages.length,
    completedCount: messages.filter((entry) => entry.completed).length,
    selectedCount: selected.length,
    freshSelectedCount: fresh.length,
    allSucceeded,
    ready:
      Number.isSafeInteger(priorCount) &&
      priorCount >= 0 &&
      priorCount <= requests.length &&
      allSucceeded &&
      selected.length > 0 &&
      messages.every((entry) => entry.completed === true) &&
      (requirement === 'quiet-drain' || fresh.length > 0),
  };
}

/** A drain can reuse settled evidence; a claimed revalidation needs a new pair. */
export function nativeDiagnosticProgress(
  events: readonly PreflightEvent[],
  priorCount: number,
  requirement: DiagnosticRequirement
) {
  const starts = events.filter((e) => e.event === 'provider_one_shot_diagnostic_start');
  const complete = events.filter((e) => e.event === 'provider_one_shot_diagnostic_complete');
  const newEvents = events.slice(priorCount);
  const freshStartCount = newEvents.filter(
    (e) => e.event === 'provider_one_shot_diagnostic_start'
  ).length;
  const freshCompleteCount = newEvents.filter(
    (e) => e.event === 'provider_one_shot_diagnostic_complete'
  ).length;
  const allSucceeded = complete.every((e) => e.ok === true);
  let outstanding = 0;
  let completionOrderValid = true;
  for (const { event } of events) {
    if (event === 'provider_one_shot_diagnostic_start') outstanding++;
    else if (event === 'provider_one_shot_diagnostic_complete') {
      outstanding--;
      if (outstanding < 0) completionOrderValid = false;
    }
  }
  return {
    startCount: starts.length,
    completeCount: complete.length,
    freshStartCount,
    freshCompleteCount,
    allSucceeded,
    completionOrderValid,
    newEvents,
    ready:
      allSucceeded &&
      completionOrderValid &&
      starts.length > 0 &&
      starts.length === complete.length &&
      (requirement === 'quiet-drain' || freshStartCount > 0),
  };
}
