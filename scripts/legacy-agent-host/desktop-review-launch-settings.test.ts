import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expandOriginalReviewLaunchSettings } from './desktop-review-launch-settings.ts';

test('original Review disclosure uses one keyboard activation and refuses stale focus', async () => {
  for (const scenario of ['normal', 'already-open', 'focus-lost', 'invalid', 'owner-lost', 'transport-rejected', 'no-open'] as const) {
    const reads = scenario === 'already-open' ? ['open'] : scenario === 'invalid' ? ['invalid'] :
      ['closed', 'focused', scenario === 'focus-lost' ? 'closed' : 'focused', scenario === 'no-open' ? 'focused' : 'open'];
    const sends: string[] = [], steps: Record<string, unknown>[] = [];
    let ownerReads = 0;
    const work = expandOriginalReviewLaunchSettings({
      async evaluate() { return reads.shift(); },
      async send(method, params) {
        sends.push(String(params?.code ?? method) + ':' + String(params?.type ?? ''));
        if (scenario === 'transport-rejected' && params?.code === 'Space') throw Error('original transport failed');
        return {};
      },
    }, {
      controlId: 'TEST-original-disclosure',
      assertOwnedRenderer() { if (++ownerReads === 4 && scenario === 'owner-lost') throw Error('owner lost'); },
      step(value) { steps.push(value); },
    });
    if (scenario === 'normal' || scenario === 'already-open') await work;
    else await assert.rejects(work);
    const spaceDowns = sends.filter(value => value === 'Space:keyDown').length;
    assert.equal(spaceDowns, ['normal', 'transport-rejected', 'no-open'].includes(scenario) ? 1 : 0, scenario);
    assert.equal(steps.length, spaceDowns, scenario);
    assert.equal(sends.some(value => /mouse/i.test(value)), false);
    if (scenario === 'normal') assert.deepEqual(sends, ['Page.bringToFront:', 'Tab:keyDown', 'Tab:keyUp', 'Space:keyDown', 'Space:keyUp']);
  }
});
