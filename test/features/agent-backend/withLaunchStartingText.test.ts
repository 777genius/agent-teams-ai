import { expect, it } from 'vitest';

import { HostTeamOperationError } from '../../../src/features/agent-backend/renderer/createHostTeamMutations';
import { withLaunchStartingText } from '../../../src/features/agent-backend/renderer/withLaunchStartingText';

it('words only the still-starting refusal and keeps its identity', () => {
  const starting = new HostTeamOperationError('launch-starting', 'unknown', 'TEST-command');
  expect(withLaunchStartingText(starting)).toMatchObject({
    code: 'launch-starting',
    outcome: 'unknown',
    commandId: 'TEST-command',
    message: expect.stringMatching(/still starting/),
  });
  const other = new HostTeamOperationError('hold', 'unknown');
  expect(withLaunchStartingText(other)).toBe(other);
});
