import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createOpenCodePollDelay,
  OPENCODE_POLL_MAX_DELAY_MS,
} from '../dist/adapters/providers/openCodePollDelay.js';

test('OpenCode readiness polls never poll faster than before and stop at the same deadline', () => {
  const far = Date.now() + 60_000;
  for (const first of [25, 50]) {
    const pause = createOpenCodePollDelay(first);
    const pauses = Array.from({ length: 8 }, () => pause(far));
    assert.equal(pauses[0], first);
    for (const [index, value] of pauses.entries()) {
      assert.ok(value >= (pauses[index - 1] ?? first), 'the interval never shrinks');
      assert.ok(value <= OPENCODE_POLL_MAX_DELAY_MS);
    }
    assert.equal(pauses.at(-1), OPENCODE_POLL_MAX_DELAY_MS);
  }
  // A pause never runs past the loop's own deadline, and an expired one still yields 1 ms.
  const pause = createOpenCodePollDelay(25);
  for (let index = 0; index < 5; index++) pause(far);
  assert.ok(pause(Date.now() + 40) <= 40);
  assert.equal(pause(Date.now() - 1), 1);
});
