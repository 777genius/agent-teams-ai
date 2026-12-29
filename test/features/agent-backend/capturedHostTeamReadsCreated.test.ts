// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { CapturedHostTeamReads } from '../../../src/features/agent-backend/main/application/CapturedHostTeamReads';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type { CapturedHostReadScope } from '../../../src/features/agent-backend/main/application/CapturedHostTeamReads';

type Binding = BackendConnectionSnapshot['bindings'][number];
const binding = (handleId: string, label = handleId): Binding =>
  ({
    handle: { handleId },
    label,
    ownerResourceRef: 'TEST-owner',
    teamResourceRef: `TEST-team-${handleId}`,
    members: [],
  }) as unknown as Binding;

function fixture(initial: Binding[] = [binding('TEST-existing')]) {
  let bindings: Binding[] = initial;
  const scope = {
    contextId: 'TEST-context',
    isCurrent: () => true,
    feature: {
      listBindings: () => ({ state: 'ready', bindings: structuredClone(bindings) }),
      authorizeHandle: () => true,
    },
  } as unknown as CapturedHostReadScope;
  const reads = new CapturedHostTeamReads(scope, {
    state: 'ready',
    bindings: structuredClone(bindings),
  } as BackendConnectionSnapshot);
  return {
    reads,
    set: (next: Binding[]) => {
      bindings = next;
    },
  };
}

describe('original Create catalog currentness', () => {
  const created = ['TEST-created-logical', 'TEST-created-execution'];

  it('admits only the bindings the original Create itself published', () => {
    const f = fixture();
    f.set([
      binding('TEST-existing'),
      binding('TEST-created-logical'),
      binding('TEST-created-execution'),
    ]);
    expect(() => f.reads.assertCurrent(created)).not.toThrow();
    // Not yet registered is still current; without the creation result nothing is admitted.
    f.set([binding('TEST-existing')]);
    expect(() => f.reads.assertCurrent(created)).not.toThrow();
    f.set([binding('TEST-existing'), binding('TEST-created-logical')]);
    expect(() => f.reads.assertCurrent()).toThrow('Host source context changed');
  });

  it('refuses any other extra, missing or changed binding', () => {
    const f = fixture();
    for (const next of [
      [binding('TEST-existing'), binding('TEST-created-logical'), binding('TEST-foreign')],
      [binding('TEST-created-logical'), binding('TEST-created-execution')],
      [binding('TEST-existing', 'TEST-renamed'), binding('TEST-created-logical')],
    ]) {
      f.set(next);
      expect(() => f.reads.assertCurrent(created)).toThrow('Host source context changed');
    }
  });

  it('still admits the own bindings when a lost reply left them in the original capture', () => {
    const f = fixture([binding('TEST-existing'), binding('TEST-created-logical')]);
    f.set([
      binding('TEST-existing'),
      binding('TEST-created-logical'),
      binding('TEST-created-execution'),
    ]);
    expect(() => f.reads.assertCurrent(created)).not.toThrow();
    f.set([binding('TEST-existing', 'TEST-renamed'), binding('TEST-created-logical')]);
    expect(() => f.reads.assertCurrent(created)).toThrow('Host source context changed');
  });
});
