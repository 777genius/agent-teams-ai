import { createHash, randomUUID } from 'node:crypto';

import { createAccuracySession } from '../../core/application/observedAccuracy';
import { createAccuracyStore } from '../infrastructure/accuracyStore';

import type { ProjectMonitorDependencies } from '../../core/application/projectMonitor';

export function createAccuracyFactory(
  directory: string
): NonNullable<ProjectMonitorDependencies['createAccuracy']> {
  const persistence = createAccuracyStore(directory);
  const identity = (text: string) => createHash('sha256').update(text).digest('hex');
  return (request, account) =>
    createAccuracySession({
      scope: JSON.stringify([
        request.contextId,
        request.projectId,
        'github.com',
        account.kind,
        account.accountId,
      ]),
      persistence,
      identity,
      generation: randomUUID,
      now: Date.now,
    });
}
