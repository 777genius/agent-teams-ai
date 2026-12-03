import { monitorFailure } from '../../../contracts';

import type { BoardReadIdentity, MonitorRequest, MonitorResponse } from '../../../contracts';

type BoardOperation = Extract<MonitorRequest, { operation: 'board' }>;
type BoardRead = (request: BoardOperation, signal: AbortSignal) => Promise<MonitorResponse>;

interface ActiveRead {
  requestId: string | undefined;
  signature: string;
  controller: AbortController;
  result: Promise<MonitorResponse>;
}

const scopeKey = (owner: number, request: Pick<BoardOperation, 'contextId' | 'projectId'>) =>
  JSON.stringify([owner, request.contextId, request.projectId]);
const cancelled = () => monitorFailure('aborted', 'Board refresh cancelled.');

/** One cancellable board operation per trusted renderer and project scope.
 * Cancel only an exact operation identity; late completions cannot publish or retire a successor.
 */
export function createBoardReadCoordinator(read: BoardRead) {
  const active = new Map<string, ActiveRead>();
  return {
    read(owner: number, request: BoardOperation): Promise<MonitorResponse> {
      const key = scopeKey(owner, request);
      const previous = active.get(key);
      const signature = JSON.stringify([
        request.windowStart,
        request.includeDeployments === true,
        request.includeLocalSessions === true,
      ]);
      if (previous && request.requestId !== undefined && previous.requestId === request.requestId) {
        return previous.signature === signature
          ? previous.result
          : Promise.resolve(
              monitorFailure('invalid_request', 'Board operation identity was reused.')
            );
      }
      if (!previous && active.size >= 16)
        return Promise.resolve(monitorFailure('unknown', 'Too many active board refreshes.'));
      previous?.controller.abort();
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
      const entry: ActiveRead = {
        requestId: request.requestId,
        signature,
        controller,
        result: Promise.resolve(cancelled()),
      };
      const result = new Promise<MonitorResponse>((resolve) => {
        const abort = () => resolve(cancelled());
        signal.addEventListener('abort', abort, { once: true });
        Promise.resolve()
          .then(() => {
            if (signal.aborted) return cancelled();
            return read(request, signal);
          })
          .then(
            (value) => resolve(signal.aborted ? cancelled() : value),
            () =>
              resolve(
                signal.aborted
                  ? cancelled()
                  : monitorFailure('unknown', 'Could not load pull requests. Try again.')
              )
          )
          .finally(() => signal.removeEventListener('abort', abort));
      }).finally(() => {
        if (active.get(key) === entry) active.delete(key);
        controller.abort();
      });
      entry.result = result;
      active.set(key, entry);
      return result;
    },
    cancel(owner: number, request: BoardReadIdentity): void {
      const entry = active.get(scopeKey(owner, request));
      if (entry?.requestId === request.requestId) entry.controller.abort();
    },
    dispose(): void {
      for (const entry of active.values()) entry.controller.abort();
      active.clear();
    },
  };
}
