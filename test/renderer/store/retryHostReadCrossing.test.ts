import { describe, expect, it, vi } from 'vitest';

import { retryHostReadCrossing } from '../../../src/renderer/store/team/retryHostReadCrossing';

const crossing = () => new Error('Host read crossed a mutation boundary');

describe('retryHostReadCrossing', () => {
  it('repeats a read that crossed a mutation until it succeeds', async () => {
    const read = vi.fn().mockRejectedValueOnce(crossing()).mockRejectedValueOnce(crossing()).mockResolvedValue('ok');
    await expect(retryHostReadCrossing(read, async () => {})).resolves.toBe('ok');
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('never repeats another failure and gives up on a persistent crossing', async () => {
    const other = vi.fn().mockRejectedValue(new Error('TEST other failure'));
    await expect(retryHostReadCrossing(other, async () => {})).rejects.toThrow('TEST other failure');
    expect(other).toHaveBeenCalledTimes(1);
    const stuck = vi.fn().mockRejectedValue(crossing());
    await expect(retryHostReadCrossing(stuck, async () => {})).rejects.toThrow('crossed a mutation');
    expect(stuck).toHaveBeenCalledTimes(21);
  });
});
