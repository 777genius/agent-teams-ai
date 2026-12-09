import { describe, expect, it, vi } from 'vitest';

import {
  executeMemberAdditionBatch,
  type MemberAdditionProgress,
} from '@renderer/components/team/dialogs/memberAdditionFlow';

describe('executeMemberAdditionBatch', () => {
  it('retries a failed binding acknowledgement without adding the member twice, then continues the batch', async () => {
    const progress = new Map<string, MemberAdditionProgress>();
    const add = vi.fn(async () => undefined);
    let attempts = 0;
    const acknowledge = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('binding reconciliation unavailable');
    });
    const entries = [
      { name: 'alice', role: 'Reviewer', model: 'model-a' },
      { name: 'bob', role: 'Builder', model: 'model-b' },
    ];

    await expect(executeMemberAdditionBatch(entries, progress, add, acknowledge)).rejects.toThrow(
      'binding reconciliation unavailable'
    );
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(entries[0]);
    expect(progress.get('alice')).toMatchObject({ acknowledged: false });

    await executeMemberAdditionBatch(entries, progress, add, acknowledge);

    expect(add).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenNthCalledWith(2, entries[1]);
    expect(acknowledge).toHaveBeenCalledTimes(3);
    expect(acknowledge).toHaveBeenNthCalledWith(1, 'alice');
    expect(acknowledge).toHaveBeenNthCalledWith(2, 'alice');
    expect(acknowledge).toHaveBeenNthCalledWith(3, 'bob');
    expect([...progress.values()].every((item) => item.acknowledged)).toBe(true);
  });

  it('does not silently treat a changed draft as the already-added member', async () => {
    const progress = new Map<string, MemberAdditionProgress>();
    const add = vi.fn(async () => undefined);
    await executeMemberAdditionBatch([{ name: 'alice', model: 'first' }], progress, add);
    await expect(
      executeMemberAdditionBatch([{ name: 'alice', model: 'changed' }], progress, add)
    ).rejects.toThrow(/different settings/);
    expect(add).toHaveBeenCalledOnce();
  });
});
