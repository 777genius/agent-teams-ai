import { describe, expect, it, vi } from 'vitest';

import { ownedKeyringReady } from '../../../scripts/e2e/pr-monitor/keyring-readiness';

const owner = "(':1.7',)";
const pid = '(uint32 1234,)';
const alias = "(objectpath '/org/freedesktop/secrets/collection/login',)";
const unlocked = '(<false>,)';

function fixture(...answers: (string | undefined)[]) {
  const call = vi.fn(async (_args: string[]) => {
    const stdout = answers.shift();
    if (stdout === undefined) throw new Error('Private bus query failed');
    return { stdout };
  });
  return { call, ready: () => ownedKeyringReady(1234, call) };
}

describe('private Linux Device Flow keyring readiness', () => {
  it('queries the bus without activating a missing Secret Service', async () => {
    const f = fixture(undefined);
    expect(await f.ready()).toBe(false);
    expect(f.call.mock.calls).toEqual([
      [
        [
          'call',
          '--session',
          '--dest',
          'org.freedesktop.DBus',
          '--object-path',
          '/org/freedesktop/DBus',
          '--method',
          'org.freedesktop.DBus.NameHasOwner',
          'org.freedesktop.secrets',
        ],
      ],
    ]);
  });

  it('refuses another daemon before calling the collection API', async () => {
    const f = fixture('(true,)', owner, '(uint32 5678,)');
    await expect(f.ready()).rejects.toThrow('Another process owns');
    expect(f.call).toHaveBeenCalledTimes(3);
  });

  it.each([
    [undefined, undefined],
    ["(objectpath '/',)", undefined],
    [alias, undefined],
    [alias, '(<true>,)'],
  ])('waits for an actual unlocked default collection: %s %s', async (collection, locked) => {
    const f = fixture('(true,)', owner, pid, collection, locked);
    expect(await f.ready()).toBe(false);
  });

  it('accepts only the original process with a real unlocked default collection', async () => {
    const f = fixture('(true,)', owner, pid, alias, unlocked, owner);
    expect(await f.ready()).toBe(true);
    expect(f.call.mock.calls.slice(3, 5)).toEqual([
      [
        [
          'call',
          '--session',
          '--dest',
          ':1.7',
          '--object-path',
          '/org/freedesktop/secrets',
          '--method',
          'org.freedesktop.Secret.Service.ReadAlias',
          'default',
        ],
      ],
      [
        [
          'call',
          '--session',
          '--dest',
          ':1.7',
          '--object-path',
          '/org/freedesktop/secrets/collection/login',
          '--method',
          'org.freedesktop.DBus.Properties.Get',
          'org.freedesktop.Secret.Collection',
          'Locked',
        ],
      ],
    ]);
  });

  it.each([undefined, "(':1.8',)"])(
    'refuses owner loss or replacement after readback: %s',
    async (finalOwner) => {
      const f = fixture('(true,)', owner, pid, alias, unlocked, finalOwner);
      expect(await f.ready()).toBe(false);
    }
  );

  it.each([
    ['malformed', pid, alias, unlocked],
    [owner, 'bad', alias, unlocked],
    [owner, pid, "(objectpath '/foreign',)", unlocked],
    [owner, pid, alias, '(true,)'],
  ])('does not accept malformed service facts', async (...answers) => {
    const f = fixture('(true,)', ...answers);
    await expect(f.ready()).rejects.toThrow();
  });
});
