import assert from 'node:assert/strict';

import { isRecord } from './visual-driver.ts';

interface InitialBoardRead {
  requestId: string;
  completed: boolean;
}

/** Observe the first actual read for this project, never an AbortSignal notification. */
export function observeInitialBoardRead(
  events: readonly unknown[],
  scope: { contextId: string; projectId: string }
): InitialBoardRead | null {
  const reads = events
    .filter(isRecord)
    .filter(
      (entry) =>
        entry.provider === 'native-board-read' &&
        entry.contextId === scope.contextId &&
        entry.projectId === scope.projectId
    );
  const startIndex = reads.findIndex(
    (entry) =>
      entry.event === 'started' && typeof entry.requestId === 'string' && entry.requestId.length > 0
  );
  if (startIndex === -1) return null;
  const started = reads[startIndex]!;
  assert(typeof started.requestId === 'string');
  const terminal = reads
    .slice(startIndex + 1)
    .find(
      (entry) =>
        entry.requestId === started.requestId &&
        (entry.event === 'completed' || entry.event === 'threw')
    );
  if (terminal) {
    assert.notEqual(terminal.event, 'threw', 'Initial native board read threw before publishing');
    assert(
      terminal.ok === true && terminal.hasValue === true,
      'Initial native board read completed without a successful value'
    );
  }
  return { requestId: started.requestId, completed: terminal !== undefined };
}
